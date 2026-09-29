import { expect, it, vi } from 'vitest'
import { createProjectWriteServices, type ProjectWriteGateway } from './project-write'
import { createAdapterRegistry } from '../app/adapter-registry'

it('does not execute writes during preparation and preserves native errors', async () => {
  const error = { code: 'preconditionFailed' as const, params: { reason: 'pendingOperation' } }
  const gateway: ProjectWriteGateway = { prepareProject: vi.fn().mockResolvedValue({ ok: false, error }), applyProject: vi.fn(), pendingProject: vi.fn(), resumeProject: vi.fn() }
  const service = createProjectWriteServices(createAdapterRegistry(), gateway)
  expect(await service.prepareProject({ path: '/project', agentId: 'claudeCli', resources: [] })).toEqual({ ok: false, error })
  expect(gateway.applyProject).not.toHaveBeenCalled()
  expect((await service.prepareProject({ path: '/project', agentId: 'codexCli', resources: [] })).ok).toBe(false)
  expect(gateway.prepareProject).toHaveBeenCalledTimes(2)
})
