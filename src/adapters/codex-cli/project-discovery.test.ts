import { expect, it } from 'vitest'
import { interpretProjectHistory } from './project-discovery'
import { CodexCliAdapter } from './adapter'
import { createProjectDiscoveryServices } from '../../application/project-discovery'

const id = '12345678-1234-1234-1234-123456789012'
const file = (sessionId = id, cwd = '/project', source: unknown = 'cli') => ({ directory: '2026/09/25', name: `rollout-2026-09-25T10-00-00-${sessionId}.jsonl`, content: JSON.stringify({ type: 'session_meta', payload: { id: sessionId, cwd, source } }), truncated: false, modifiedAt: 100 })
it('discovers normal sessions with saved titles and excludes subagents and unrelated files', () => {
  const result = interpretProjectHistory({ directories: [], incomplete: false, indexContent: JSON.stringify({ id, thread_name: 'Saved' }), files: [file(), file('22345678-1234-1234-1234-123456789012', '/project', { subagent: {} }), { ...file(), name: 'other.jsonl' }, { ...file(), directory: 'archived_sessions' }] })
  expect(result.incomplete).toBe(false)
  expect(result.projects).toHaveLength(1)
  expect(result.projects[0]).toMatchObject({ agentId: 'codexCli', path: '/project', sessionIds: [id], sessionFiles: [{ title: 'Saved' }] })
})
it('reports damaged metadata without losing readable sessions', () => {
  const result = interpretProjectHistory({ directories: [], incomplete: false, files: [file(), { ...file(), content: 'broken' }] })
  expect(result.incomplete).toBe(true)
  expect(result.projects).toHaveLength(1)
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
it('uses the existing discovery service to group sessions by cwd', async () => {
  const service = createProjectDiscoveryServices([new CodexCliAdapter()], async (request) => {
    expect(request.root).toBe('.codex/sessions')
    return { directories: [], incomplete: false, files: [file(), file('22345678-1234-1234-1234-123456789012'), file('32345678-1234-1234-1234-123456789012', '/other/project')] }
  })
  const result = await service.load()
  expect(service.agentIds).toEqual(['codexCli'])
  expect(result.projects).toHaveLength(2)
  expect(result.projects.find((project) => project.path === '/project')?.sessionCount).toBe(2)
})
