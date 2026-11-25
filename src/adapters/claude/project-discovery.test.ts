import { describe, expect, it } from 'vitest'
import { interpretProjectHistory } from './project-discovery'
import type { ProjectHistorySnapshot } from '../../contracts/project-discovery'

const id = '12345678-1234-1234-1234-123456789012'
const file = (content: string, name = `${id}.jsonl`) => ({ directory: '-Users-a-my-app', name, content, truncated: false })
const snapshot = (files: ProjectHistorySnapshot['files']): ProjectHistorySnapshot => ({ directories: ['-Users-a-my-app'], files, incomplete: false })
describe('Claude project discovery', () => {
  it('preserves POSIX literal backslashes in registry and session paths', () => {
    const cwd = '/Users/demo/project\\'
    const input = { ...snapshot([file(JSON.stringify({ sessionId: id, cwd }))]), indexContent: JSON.stringify({ projects: { [cwd]: {} } }) }
    expect(interpretProjectHistory(input).projects.map(project => project.path)).toEqual([cwd, cwd])
  })
  it('uses main session modification time and excludes subagent updates', () => {
    const result = interpretProjectHistory(snapshot([
      { ...file(JSON.stringify({ sessionId: id, cwd: '/project' })), modifiedAt: 100 },
      { ...file('{}', 'agent-internal.jsonl'), modifiedAt: 200 },
    ]))
    expect(result.projects[0].updatedAt).toBe(100)
  })
  it('uses the newest timestamp from a valid session tail for project ordering', () => {
    const result = interpretProjectHistory(snapshot([{ ...file(JSON.stringify({ sessionId: id, cwd: '/project', timestamp: '2026-09-20T10:00:00Z' })), modifiedAt: 100, tailContent: JSON.stringify({ timestamp: '2026-09-25T12:00:00Z' }) }]))
    expect(result.projects[0]).toMatchObject({ createdAt: Date.parse('2026-09-20T10:00:00Z'), updatedAt: Date.parse('2026-09-25T12:00:00Z') })
  })
  it('uses cwd without reversing ambiguous directory encoding and tolerates damaged lines', () => {
    const result = interpretProjectHistory(snapshot([file(`broken\n${JSON.stringify({ sessionId: id, cwd: '/Users/a/my-app' })}`)]))
    expect(result.projects[0].path).toBe('/Users/a/my-app')
    expect(result.projects[0].sessionIds).toEqual([id])
    expect(result.incomplete).toBe(false)
  })
  it('supports Windows paths and deduplicates repeated records', () => {
    const line = JSON.stringify({ sessionId: id, cwd: 'C:\\Users\\a\\my-app' })
    const result = interpretProjectHistory(snapshot([file(`${line}\n${line}`), file(line)]))
    expect(result.projects[0].path).toBe('C:\\Users\\a\\my-app')
    expect(result.projects[0].sessionIds).toHaveLength(1)
  })
  it('does not count subagent files or sidechain records', () => {
    const result = interpretProjectHistory(snapshot([file(JSON.stringify({ sessionId: id, cwd: '/project', isSidechain: true })), file('{}', 'agent-example.jsonl')]))
    expect(result.projects[0].sessionIds).toEqual([])
  })
  it('preserves unknown and empty projects without inventing paths', () => {
    const unknown = interpretProjectHistory(snapshot([file('invalid')]))
    expect(unknown.projects[0]).toMatchObject({ path: null, sessionIds: [id] })
    expect(unknown.incomplete).toBe(true)
    expect(interpretProjectHistory(snapshot([])).projects[0]).toMatchObject({ path: null, sessionIds: [] })
  })
})

it('retains session discovery when the optional project registry is malformed', () => {
  const result = interpretProjectHistory({ ...snapshot([file(JSON.stringify({ sessionId: id, cwd: '/project' }))]), indexContent: '{invalid' })
  expect(result.projects[0].path).toBe('/project')
  expect(result.incomplete).toBe(true)
})
