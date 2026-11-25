import { describe, expect, it } from 'vitest'
import { parseSession, sessionFileId, sessionResumeCommand } from './project-session'

const id = '12345678-1234-1234-1234-123456789012'
const reference = { agentId: 'codex' as const, path: `.codex/sessions/2026/09/25/rollout-2026-09-25T10-00-00-${id}.jsonl` }
const meta = { type: 'session_meta', payload: { id, cwd: '/project', timestamp: '2026-09-25T10:00:00Z', source: 'cli' } }
const user = (turn: string, text: string) => ({ type: 'response_item', payload: { type: 'message', role: 'user', internal_chat_message_metadata_passthrough: { turn_id: turn }, content: [{ type: 'input_text', text }] } })
const parse = (records: unknown[], title?: string) => parseSession({ ...reference, title }, { content: records.map((record) => JSON.stringify(record)).join('\n'), checksum: 'hash' })

describe('Codex session summaries', () => {
  it('keeps POSIX literal backslashes when resuming a session', () => {
    const cwd = '/Users/demo/project\\'
    expect(sessionResumeCommand(parse([{ ...meta, payload: { ...meta.payload, cwd } }, user('one', 'Hello')])).cwd).toBe(cwd)
  })
  it('counts distinct user message keys across paired events and responses', () => {
    const result = parse([meta, user('one', 'Hello'), { type: 'event_msg', payload: { type: 'user_message', turn_id: 'one', message: 'Hello' } }, user('two', 'Hello'), user('three', 'Last')])
    expect(result).toMatchObject({ userMessageCount: 3, title: 'Hello', preview: 'Last', projectPath: '/project' })
    expect(sessionResumeCommand(result)).toEqual({ cwd: '/project', executable: 'codex', args: ['resume', id] })
  })
  it('does not count legacy user records without a stable message key', () => {
    const response = { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hello' }] } }
    const event = { type: 'event_msg', payload: { type: 'user_message', message: 'Hello' } }
    expect(parse([meta, response, event, response, event]).userMessageCount).toBe(0)
  })
  it('accepts desktop continuation filenames while retaining the primary session ID', () => {
    const continuationId = '22345678-1234-1234-1234-123456789012'
    const continuation = { ...reference, path: `.codex/sessions/2026/09/25/rollout-2026-09-25T10-00-00-${id}_${continuationId}.jsonl` }

    expect(sessionFileId(continuation.path.split('/').at(-1)!)).toBe(id)
    expect(parseSession(continuation, { content: JSON.stringify(meta), checksum: 'hash' }).id).toBe(id)
  })
  it('excludes injected context and assistant messages, keeps image sends and saved titles', () => {
    const result = parse([meta, user('context', '# AGENTS.md instructions for /project'), user('env', '<environment_context>private</environment_context>'),
      user('one', 'First'), { type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Reply' }] } },
      { type: 'response_item', timestamp: '2026-09-25T11:00:00Z', payload: { type: 'message', role: 'user', content: [{ type: 'input_image' }] } },
    ], 'Saved title')
    expect(result).toMatchObject({ title: 'Saved title', userMessageCount: 1, preview: '', createdAt: '2026-09-25T10:00:00.000Z', updatedAt: '2026-09-25T11:00:00.000Z' })
  })
  it('rejects child sessions and identity mismatches but tolerates partial JSON lines', () => {
    expect(() => parse([{ ...meta, payload: { ...meta.payload, source: { subagent: { thread_spawn: {} } } } }])).toThrow()
    expect(() => parse([{ ...meta, payload: { ...meta.payload, id: 'other' } }])).toThrow()
    expect(() => parse([])).toThrow()
    expect(parseSession(reference, { content: `${JSON.stringify(meta)}\n${JSON.stringify(user('one', 'Hello'))}\n{"broken":`, checksum: 'hash' }).userMessageCount).toBe(1)
  })
})

it('按来源组合识别 Desktop、CLI，未知值不猜测', () => {
  for (const [originator, source, expected] of [
    ['Codex Desktop', 'vscode', 'desktop'], ['Codex Desktop', 'exec', 'desktop'],
    ['codex_work_desktop', 'vscode', 'desktop'], ['codex-tui', 'cli', 'cli'],
    ['codex_sdk_ts', 'exec', 'unknown'], ['other', 'vscode', 'unknown'], ['', 'cli', 'unknown'],
  ]) expect(parse([{ ...meta, payload: { ...meta.payload, originator, source } }]).origin).toBe(expected)
})

it('retains UNC project paths for session resume', () => {
  const cwd = String.raw`\\server\share\project`
  expect(parse([{ ...meta, payload: { ...meta.payload, cwd } }]).projectPath).toBe(cwd)
})
