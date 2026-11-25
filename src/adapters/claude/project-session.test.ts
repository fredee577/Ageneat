import { describe, expect, it } from 'vitest'
import { parseSession, sessionResumeCommand } from './project-session'
const id = '12345678-1234-1234-1234-123456789012'
const reference = { agentId: 'claude' as const, path: `.claude/projects/project/${id}.jsonl` }
const user = (uuid: string, text = 'Same text') => ({ sessionId: id, type: 'user', uuid, cwd: '/project', timestamp: '2026-08-05T00:00:00Z', message: { content: text } })
const parse = (records: unknown[]) => parseSession(reference, { content: records.map((record) => JSON.stringify(record)).join('\n'), checksum: 'hash' })

describe('Claude session summaries', () => {
  it('keeps POSIX literal backslashes when resuming a session', () => {
    const cwd = '/Users/demo/project\\'
    expect(sessionResumeCommand(parse([{ ...user('one'), cwd }])).cwd).toBe(cwd)
  })
  it('counts distinct user sends, excluding tools, injected records and subagents', () => {
    const summary = parse([user('one'), user('one'), user('two'),
      { ...user('tool'), message: { content: [{ type: 'tool_result', content: 'result' }] } },
      { ...user('meta'), isMeta: true }, { ...user('compact'), isCompactSummary: true },
      { ...user('injected'), origin: { kind: 'agent' } },
      { ...user('child'), isSidechain: true }, { ...user('assistant'), type: 'assistant' },
      { ...user('image'), message: { content: [{ type: 'image', source: {} }] } },
    ])
    expect(summary.userMessageCount).toBe(3)
  })
  it('prefers saved titles and selects the latest user text, with creation and activity times', () => {
    const summary = parse([user('one', 'First'), { type: 'ai-title', sessionId: id, aiTitle: 'AI title' },
      { type: 'custom-title', sessionId: id, customTitle: 'My title' },
      { ...user('last', 'Last\nmessage'), timestamp: '2026-08-05T01:00:00Z' },
      { ...user('reply'), type: 'assistant', timestamp: '2026-08-05T02:00:00Z' },
    ])
    expect(summary).toMatchObject({ title: 'My title', preview: 'Last message', userMessageCount: 2, createdAt: '2026-08-05T00:00:00.000Z', updatedAt: '2026-08-05T02:00:00.000Z' })
    expect(sessionResumeCommand(summary)).toEqual({ cwd: '/project', executable: 'claude', args: ['--resume', id] })
  })
  it('falls back to user text and rejects a wholly unreadable transcript', () => {
    expect(parse([user('one', 'Fallback')]).title).toBe('Fallback')
    expect(() => parseSession(reference, { content: 'damaged', checksum: 'hash' })).toThrow()
    expect(parseSession(reference, { content: `damaged\n${JSON.stringify(user('one'))}`, checksum: 'hash' }).userMessageCount).toBe(1)
  })
})

it('retains UNC project paths for session resume', () => {
  const cwd = String.raw`\\server\share\project`
  expect(parse([{ ...user('one'), cwd }]).projectPath).toBe(cwd)
})
