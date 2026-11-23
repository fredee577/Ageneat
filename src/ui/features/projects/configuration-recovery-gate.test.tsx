import { beforeEach, expect, it, vi } from 'vitest'
import { ProjectConfigurationPage, ProjectConfigurationEditor } from './new-project-page'

const hooks = vi.hoisted(() => ({ value: null as unknown, effect: null as (() => void) | null }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: () => [hooks.value, (value: unknown) => { hooks.value = value }],
  useEffect: (effect: () => void) => { hooks.effect = effect },
}))
beforeEach(() => { hooks.value = null; hooks.effect = null })
it.each(['project', 'user'] as const)('%s 恢复结束前不挂载编辑器', async scope => {
  let finish!: () => void
  const services = {
    pendingProject: vi.fn(async () => ({ ok: true, value: {} })),
    resumeProject: vi.fn(async () => { await new Promise<void>(resolve => { finish = resolve }); return { ok: true, value: {} } }),
  }
  const props = { scope, initialProject: { path: '/scope', agentId: 'claude' }, services } as unknown as Parameters<typeof ProjectConfigurationPage>[0]
  expect(ProjectConfigurationPage(props)).toBeNull()
  hooks.effect!()
  await Promise.resolve()
  expect(services.resumeProject).toHaveBeenCalledOnce()
  expect(ProjectConfigurationPage(props)).toBeNull()
  finish()
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(ProjectConfigurationPage(props)?.type).toBe(ProjectConfigurationEditor)
})
it('新建页面不触发恢复检查', () => {
  const services = { pendingProject: vi.fn() }
  const props = { services } as unknown as Parameters<typeof ProjectConfigurationPage>[0]
  expect(ProjectConfigurationPage(props)?.type).toBe(ProjectConfigurationEditor)
  hooks.effect!()
  expect(services.pendingProject).not.toHaveBeenCalled()
})
