import { expect, it, vi, beforeEach } from 'vitest'
import { createPluginRemovalServices } from './plugin-removal'
import { scanUserResourceStage } from './resource-scan'
import { isMissingPlugin } from './plugin-files'
import type { PluginScanRow } from './plugin-scan'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
vi.mock('./resource-scan', () => ({ scanUserResourceStage: vi.fn() }))
vi.mock('./plugin-files', () => ({ isMissingPlugin: vi.fn() }))
const row = (id: string): PluginScanRow => ({ id, agentId: 'claude', name: id, description: '', identifier: id, path: '/library', status: 'invalid', selected: true, readOnly: false, tags: [] })
beforeEach(() => {
  vi.mocked(scanUserResourceStage).mockReset().mockResolvedValue({ ok: true, value: { agentId: 'claude', rootAvailable: true, skippedPaths: [], resources: [] } })
  vi.mocked(isMissingPlugin).mockReset().mockResolvedValue(true)
})
function setup() {
  let revision = 0
  const deletion = {
    prepare: vi.fn(async (resourceId: string) => ({ ok: true as const, value: { resourceId, checksum: `r${revision}`, items: [{ scope: 'library' as const, item: 'files' as const, path: resourceId }] } })),
    remove: vi.fn(async () => { revision++; return { ok: true as const, value: undefined } }),
  }
  const gateway = { readPluginSource: vi.fn(async () => ({ ok: true, value: { agentId: 'claude', identifier: 'demo' } })) } as unknown as NativeGateway
  return { deletion, services: createPluginRemovalServices({} as AdapterRegistry, gateway, deletion) }
}
it('同一 Agent 每阶段只扫描一次；确认后逐项刷新版本并删除', async () => {
  const { services, deletion } = setup()
  const prepared = await services.prepare([row('plugin/claude/a'), row('plugin/claude/b')])
  expect(deletion.remove).not.toHaveBeenCalled()
  expect(scanUserResourceStage).toHaveBeenCalledTimes(1)
  const update = vi.fn()
  await services.remove(prepared.entries, update)
  expect(scanUserResourceStage).toHaveBeenCalledTimes(2)
  expect(deletion.remove).toHaveBeenNthCalledWith(1, { resourceId: 'plugin/claude/a', checksum: 'r0' })
  expect(deletion.remove).toHaveBeenNthCalledWith(2, { resourceId: 'plugin/claude/b', checksum: 'r1' })
  expect(update.mock.calls).toEqual([['plugin/claude/a', true], ['plugin/claude/b', true]])
})
it('恢复安装、只读或无法确认的项目不进入清单', async () => {
  const { services, deletion } = setup()
  vi.mocked(isMissingPlugin).mockResolvedValue(false)
  const result = await services.prepare([row('plugin/claude/a'), { ...row('plugin/claude/b'), readOnly: true }])
  expect(result.entries).toEqual([])
  expect(result.skipped).toHaveLength(2)
  expect(deletion.prepare).not.toHaveBeenCalled()
})
it('确认后恢复安装时不删除', async () => {
  const { services, deletion } = setup()
  const result = await services.prepare([row('plugin/claude/a')])
  vi.mocked(isMissingPlugin).mockResolvedValue(false)
  const update = vi.fn()
  await services.remove(result.entries, update)
  expect(deletion.remove).not.toHaveBeenCalled()
  expect(update).toHaveBeenCalledWith('plugin/claude/a', false)
})
it('删除范围新增时跳过该项，继续后续项目', async () => {
  const { services, deletion } = setup()
  const result = await services.prepare([row('plugin/claude/a'), row('plugin/claude/b')])
  deletion.prepare.mockResolvedValueOnce({ ok: true, value: { resourceId: 'plugin/claude/a', checksum: 'new', items: [{ scope: 'library', item: 'files', path: '/new-target' }] } })
  const update = vi.fn()
  await services.remove(result.entries, update)
  expect(update.mock.calls).toEqual([['plugin/claude/a', false], ['plugin/claude/b', true]])
  expect(deletion.remove).toHaveBeenCalledTimes(1)
})
