import { expect, it, vi } from 'vitest'
import { loadResourceUsage } from './resource-usage'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { ResourceUsageLock } from '../contracts/resource-usage'

const adapters = { get: () => ({ configurationResourcePaths: (_: unknown, scope: string, id: string) => [`${scope}/skills/${id.slice(6)}`] }) } as unknown as AdapterRegistry
const user: ResourceUsageLock = { scope: 'user', agentId: 'claude', path: '/home/demo', projectId: null, projectName: null, resourceIds: ['skill/demo', 'skill/demo', 'mcp/example'], outputs: [{ path: 'user/skills/demo', mode: 'symlink', target: '/library/demo' }] }
it('一次读取聚合两级引用、去重并区分 Copy 与 Symlink', async () => {
  const readResourceUsage = vi.fn(async () => ({ ok: true as const, value: { incomplete: false, locks: [user, user, { ...user, scope: 'project' as const, path: '/project', projectId: 'id', projectName: 'Demo', outputs: [{ path: 'project/skills/demo', mode: 'copy' as const, target: null }] }] } }))
  const result = await loadResourceUsage({ readResourceUsage }, adapters)
  expect(readResourceUsage).toHaveBeenCalledTimes(1)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.value.incomplete).toBe(false)
  expect(result.value.byResourceId['skill/demo']).toHaveLength(2)
  expect(result.value.byResourceId['skill/demo'].map(item => item.skillMode)).toEqual(['symlink', 'copy'])
  expect(result.value.byResourceId['skill/demo'][0].target).toBe('/library/demo')
  expect(result.value.byResourceId['mcp/example'][0].skillMode).toBeUndefined()
})
it('无法解析模式时保留引用并标记不完整，不猜测 Copy', async () => {
  const result = await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { incomplete: false, locks: [{ ...user, outputs: [] }] } }) }, adapters)
  expect(result.ok && result.value.incomplete).toBe(true)
  expect(result.ok && result.value.byResourceId['skill/demo'][0].skillMode).toBeUndefined()
})
it('保留部分读取标记和整体技术失败', async () => {
  expect(await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { incomplete: true, locks: [] } }) }, adapters)).toMatchObject({ ok: true, value: { incomplete: true } })
  expect(await loadResourceUsage({ readResourceUsage: async () => { throw new Error() } }, adapters)).toMatchObject({ ok: false, error: { code: 'operationFailed' } })
})

it('复用 Claude 与 Codex Adapter 解析两级 Skill 输出路径', async () => {
  const { ClaudeAdapter } = await import('../adapters/claude/adapter')
  const { CodexAdapter } = await import('../adapters/codex/adapter')
  const registered = [new ClaudeAdapter(), new CodexAdapter()]
  const registry: AdapterRegistry = { get: id => registered.find(adapter => adapter.agentId === id), has: id => registered.some(adapter => adapter.agentId === id) }
  const locks: ResourceUsageLock[] = registered.flatMap(adapter => (['user', 'project'] as const).map(scope => ({ ...user, agentId: adapter.agentId, scope, outputs: [{ path: `.${adapter.agentId}/skills/demo`, mode: 'copy', target: null }] })))
  const result = await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { incomplete: false, locks } }) }, registry)
  expect(result.ok && result.value.incomplete).toBe(false)
  expect(result.ok && result.value.byResourceId['skill/demo']).toHaveLength(4)
})
