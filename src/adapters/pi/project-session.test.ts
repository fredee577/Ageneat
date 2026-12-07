import { expect, it } from 'vitest'
import { interpretProjectHistory, parseSession, sessionResumeCommand } from './project-session'

it('从 Pi 带 Z 时间戳的真实格式记录关联项目和 hello 会话', () => {
  const id = '01a24724-6318-73ed-bb9b-6dc9eaebe499'
  const name = `2026-12-05T16-58-16-729Z_${id}.jsonl`
  const directory = '--Users-fredee-myProject-skilltest4--'
  const cwd = '/Users/fredee/myProject/skilltest4'
  const content = [
    { type: 'session', version: 3, id, timestamp: '2026-12-05T16:58:16.729Z', cwd },
    { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'hello' }] } },
  ].map(value => JSON.stringify(value)).join('\n')
  const result = interpretProjectHistory({ directories: [directory], files: [{ directory, name, content, truncated: false }], incomplete: false })
  const path = `.pi/agent/sessions/${directory}/${name}`
  expect(result.incomplete).toBe(false)
  expect(result.projects).toHaveLength(1)
  expect(result.projects[0]).toMatchObject({ path: cwd, sessionIds: [id], sessionFiles: [{ id, path, title: 'hello' }] })
  const session = parseSession({ agentId: 'piAgent', path }, { content, checksum: 'hash' })
  expect(session).toMatchObject({ title: 'hello', userMessageCount: 1, projectPath: cwd })
  expect(sessionResumeCommand(session)).toEqual({ executable: 'pi', args: ['--session', id], cwd })
})
