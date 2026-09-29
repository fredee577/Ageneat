import { expect, it, vi } from 'vitest'
import { createProjectWriteServices, type ProjectWriteGateway } from './project-write'
import { createAdapterRegistry } from '../app/adapter-registry'

it('does not execute writes during preparation and preserves native errors', async () => {
  const error = { code: 'preconditionFailed' as const, params: { reason: 'pendingOperation' } }
  const gateway: ProjectWriteGateway = { prepareProject: vi.fn().mockResolvedValue({ ok: false, error }), applyProject: vi.fn(), pendingProject: vi.fn(), resumeProject: vi.fn(), inspectProjectClear: vi.fn(), clearProject: vi.fn() }
  const service = createProjectWriteServices(createAdapterRegistry(), gateway)
  expect(await service.prepareProject({ path: '/project', agentId: 'claudeCli', resources: [] })).toEqual({ ok: false, error })
  expect(gateway.applyProject).not.toHaveBeenCalled()
  expect((await service.prepareProject({ path: '/project', agentId: 'codexCli', resources: [] })).ok).toBe(false)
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
  const request = { path: '/project', agentId: 'claudeCli' as const }
  await expect(service.inspectProjectClear(request)).resolves.toEqual({ ok: true, value: check })
  await expect(service.clearProject(request, 'keepModified')).resolves.toEqual({ ok: true, value: cleared })
  expect(gateway.clearProject).toHaveBeenCalledWith(request, 'keepModified')
})
