import { expect, it, vi } from 'vitest'
import { createAgentSettingsServices } from './agent-settings'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { ProjectFile } from '../contracts/project-write'

function fixture() {
  const source: ProjectFile = { path: '.claude/settings.json', hash: 'latest', bytes: [...new TextEncoder().encode('{"permissions":{"defaultMode":"plan"},"env":{"KEEP":"value"}}')] }
  const saved = { ...source, hash: 'saved', bytes: [...new TextEncoder().encode('{"autoUpdatesChannel":"stable"}')] }
  const gateway = { readAgentSettings: vi.fn(async () => ({ ok: true as const, value: source })), writeAgentSettings: vi.fn(async () => ({ ok: true as const, value: saved })) }
  return { gateway, source, services: createAgentSettingsServices('claude', createAdapterRegistry(), gateway)! }
}
it('读取后保存会重新取最新哈希，仅提交 Adapter 声明的字段', async () => {
  const { gateway, services, source } = fixture()
  expect((await services.load()).ok).toBe(true)
  source.hash = 'changed-externally'
  expect(await services.save('updateChannel', 'stable')).toMatchObject({ ok: true, value: [{ id: 'autoDangerousMode' }, { id: 'updateChannel', value: 'stable' }] })
  expect(gateway.readAgentSettings).toHaveBeenCalledTimes(2)
  expect(gateway.readAgentSettings).toHaveBeenLastCalledWith('claude')
  expect(gateway.writeAgentSettings).toHaveBeenCalledWith({ agentId: 'claude', expectedHash: 'changed-externally', changes: [{ path: ['autoUpdatesChannel'], value: 'stable' }] })
})
it('损坏的配置或不允许的值不触发写入', async () => {
  const { gateway, services, source } = fixture()
  expect((await services.save('updateChannel', 'preview')).ok).toBe(false)
  source.bytes = [...new TextEncoder().encode('{broken')]
  expect((await services.load()).ok).toBe(false)
  expect((await services.save('autoDangerousMode', true)).ok).toBe(false)
  expect(gateway.writeAgentSettings).not.toHaveBeenCalled()
})
it('原样返回读取与执行失败；无能力的 Agent 不展示快捷设置', async () => {
  const { gateway } = fixture()
  const failure = { ok: false as const, error: { code: 'preconditionFailed' as const, params: {} } }
  const readFailure = createAgentSettingsServices('claude', createAdapterRegistry(), { ...gateway, readAgentSettings: async () => failure })!
  expect(await readFailure.load()).toEqual(failure)
  expect(await readFailure.save('autoDangerousMode', false)).toEqual(failure)
  const writeFailure = createAgentSettingsServices('claude', createAdapterRegistry(), { ...gateway, writeAgentSettings: async () => failure })!
  expect(await writeFailure.save('autoDangerousMode', false)).toEqual(failure)
  expect(createAgentSettingsServices('codex', createAdapterRegistry(), gateway)).toBeUndefined()
})
