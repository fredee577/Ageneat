import { expect, it, vi } from 'vitest'
import { createProjectWriteServices, type ProjectWriteGateway } from './project-write'
import { createAdapterRegistry } from '../app/adapter-registry'

it('does not execute writes during preparation and preserves native errors', async () => {
  const error = { code: 'preconditionFailed' as const, params: { reason: 'pendingOperation' } }
  const gateway: ProjectWriteGateway = { prepareProject: vi.fn().mockResolvedValue({ ok: false, error }), applyProject: vi.fn(), pendingProject: vi.fn(), resumeProject: vi.fn(), inspectProjectClear: vi.fn(), clearProject: vi.fn() }
  const service = createProjectWriteServices(createAdapterRegistry(), gateway)
  expect(await service.prepareProject({ path: '/project', agentId: 'claude', resources: [] })).toEqual({ ok: false, error })
  expect(gateway.applyProject).not.toHaveBeenCalled()
  expect((await service.prepareProject({ path: '/project', agentId: 'codex', resources: [] })).ok).toBe(false)
  expect(gateway.prepareProject).toHaveBeenCalledTimes(2)
})

it('forwards project clear inspection and the selected delete mode', async () => {
  const check = { modifiedPaths: ['.claude/CLAUDE.md'] }
  const cleared = { failedPaths: [] }
  const gateway: ProjectWriteGateway = {
    prepareProject: vi.fn(), applyProject: vi.fn(), pendingProject: vi.fn(), resumeProject: vi.fn(),
    inspectProjectClear: vi.fn().mockResolvedValue({ ok: true, value: check }),
    clearProject: vi.fn().mockResolvedValue({ ok: true, value: cleared }),
  }
  const service = createProjectWriteServices(createAdapterRegistry(), gateway)
  const request = { path: '/project', agentId: 'claude' as const }
  await expect(service.inspectProjectClear(request)).resolves.toEqual({ ok: true, value: check })
  await expect(service.clearProject(request, 'keepModified')).resolves.toEqual({ ok: true, value: cleared })
  expect(gateway.clearProject).toHaveBeenCalledWith(request, 'keepModified')
})

it('类实例接口保留恢复检查、执行和恢复方法及其接收者', async () => {
  class Gateway {
    calls: string[] = []
    async prepareProject() { return { ok: false as const, error: { code: 'unsupported' as const, params: {} } } }
    async pendingProject(path: string) { this.calls.push(`pending:${path}`); return { ok: true as const, value: null } }
    async applyProject(_plan: import('../contracts/project-write').ProjectPlan) { this.calls.push('apply'); return { ok: true as const, value: { projectId: 'test', path: '/project', skippedSkills: [] } } }
    async resumeProject(path: string) { this.calls.push(`resume:${path}`); return { ok: true as const, value: { projectId: 'test', path: '/project', skippedSkills: [] } } }
    async inspectProjectClear() { return { ok: true as const, value: { modifiedPaths: [] } } }
    async clearProject() { return { ok: true as const, value: { failedPaths: [] } } }
  }
  const gateway = new Gateway()
  const service = createProjectWriteServices(createAdapterRegistry(), gateway)
  await expect(service.pendingProject('/project')).resolves.toEqual({ ok: true, value: null })
  await expect(service.applyProject({} as import('../contracts/project-write').ProjectPlan)).resolves.toEqual({ ok: true, value: { projectId: 'test', path: '/project', skippedSkills: [] } })
  await expect(service.resumeProject('/project')).resolves.toEqual({ ok: true, value: { projectId: 'test', path: '/project', skippedSkills: [] } })
  expect(gateway.calls).toEqual(['pending:/project', 'apply', 'resume:/project'])
})
