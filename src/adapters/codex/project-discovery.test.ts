import { expect, it } from 'vitest'
import { interpretProjectHistory } from './project-discovery'
import { CodexAdapter } from './adapter'
import { createProjectDiscoveryServices } from '../../application/project-discovery'

const id = '12345678-1234-1234-1234-123456789012'
const file = (sessionId = id, cwd = '/project', source: unknown = 'cli') => ({ directory: '2026/09/25', name: `rollout-2026-09-25T10-00-00-${sessionId}.jsonl`, content: JSON.stringify({ type: 'session_meta', payload: { id: sessionId, cwd, source } }), truncated: false, modifiedAt: 100 })
it('discovers normal sessions with saved titles and excludes subagents and unrelated files', () => {
  const result = interpretProjectHistory({ directories: [], incomplete: false, indexContent: JSON.stringify({ id, thread_name: 'Saved' }), files: [file(), file('22345678-1234-1234-1234-123456789012', '/project', { subagent: {} }), { ...file(), name: 'other.jsonl' }, { ...file(), directory: 'archived_sessions' }] })
  expect(result.incomplete).toBe(false)
  expect(result.projects).toHaveLength(1)
  expect(result.projects[0]).toMatchObject({ agentId: 'codex', path: '/project', sessionIds: [id], sessionFiles: [{ title: 'Saved' }] })
})
it('reports damaged metadata without losing readable sessions', () => {
  const result = interpretProjectHistory({ directories: [], incomplete: false, files: [file(), { ...file(), content: 'broken' }] })
  expect(result.incomplete).toBe(true)
  expect(result.projects).toHaveLength(1)
  expect(result.projects[0].discoveryIncomplete).toBe(true)
  expect(result.projects[0].sessionsIncomplete).toBeUndefined()
})
it('跳过继承父会话元数据的子 Agent，但仍拒绝自身身份不匹配', () => {
  const childId = '22345678-1234-1234-1234-123456789012'
  const child = file(childId, '/project', { subagent: { thread_spawn: { parent_thread_id: id } } })
  child.content += '\n' + file().content
  const snapshot = { directories: [], incomplete: false, files: [file(), child] }
  const result = interpretProjectHistory(snapshot)
  expect(result.incomplete).toBe(false)
  expect(result.projects).toHaveLength(1)
  expect(result.projects[0].discoveryIncomplete).toBe(false)
  expect(interpretProjectHistory({ ...snapshot, files: [{ ...child, name: file().name }] }).incomplete).toBe(true)
})
it('discovers desktop continuation files with a trailing session suffix', () => {
  const continuationId = '22345678-1234-1234-1234-123456789012'
  const result = interpretProjectHistory({
    directories: [],
    incomplete: false,
    files: [{ ...file(), modifiedAt: 200, name: `rollout-2026-09-25T10-00-00-${id}_${continuationId}.jsonl` }],
  })

  expect(result.projects).toHaveLength(1)
  expect(result.projects[0]).toMatchObject({ path: '/project', sessionIds: [id], updatedAt: 200 })
})
it('uses a bounded tail window for the latest activity without reading the full session', () => {
  const content = JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/project', timestamp: '2026-09-20T10:00:00Z' } })
  const result = interpretProjectHistory({ directories: [], incomplete: false, files: [{ ...file(), content, modifiedAt: 100, tailContent: JSON.stringify({ timestamp: '2026-09-25T12:00:00Z' }) }] })
  expect(result.projects[0]).toMatchObject({ createdAt: Date.parse('2026-09-20T10:00:00Z'), updatedAt: Date.parse('2026-09-25T12:00:00Z') })
})
it('marks Codex Desktop scratch directories for optional project-list filtering', () => {
  const result = interpretProjectHistory({ directories: [], incomplete: false, files: [file(id, '/Users/example/Documents/Codex/2026-08-17/new-chat')] })
  expect(result.projects[0].filterReasons).toEqual(['codex.desktopScratchPath'])
})
it('uses the existing discovery service to group sessions by cwd', async () => {
  const service = createProjectDiscoveryServices([new CodexAdapter()], async (request) => {
    expect(request.root).toBe('.codex/sessions')
    return { directories: [], incomplete: false, files: [file(), file('22345678-1234-1234-1234-123456789012'), file('32345678-1234-1234-1234-123456789012', '/other/project')] }
  })
  const result = await service.load()
  expect(service.agentIds).toEqual(['codex'])
  expect(result.projects).toHaveLength(2)
  expect(result.projects.find((project) => project.path === '/project')?.sessionCount).toBe(2)
})

it('发现压缩会话并按 ID 去重，优先选择可用的未压缩文件', () => {
  const plain = file()
  const compressed = { ...plain, name: plain.name + '.zst', truncated: true, modifiedAt: 300 }
  for (const files of [[compressed, plain], [plain, compressed]]) {
    const result = interpretProjectHistory({ directories: [], incomplete: false, files })
    expect(result.projects).toHaveLength(1)
    expect(result.projects[0].sessionFiles?.[0].path).toBe('.codex/sessions/2026/09/25/' + plain.name)
  }
  const result = interpretProjectHistory({ directories: [], incomplete: false, files: [compressed] })
  expect(result.projects[0]).toMatchObject({ path: '/project', updatedAt: 300 })
  expect(result.projects[0].sessionFiles?.[0].path.endsWith('.jsonl.zst')).toBe(true)
})
