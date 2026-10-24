import { expect, it, vi } from 'vitest'
import { loadResourceUsage } from './resource-usage'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { ResourceUsageLock } from '../contracts/resource-usage'

const adapters = { get: () => ({ configurationResourcePaths: (_: unknown, scope: string, id: string) => [`${scope}/skills/${id.slice(6)}`] }) } as unknown as AdapterRegistry
const user: ResourceUsageLock = { scope: 'user', agentId: 'claude', path: '/home/demo', projectId: null, projectName: null, resourceIds: ['skill/demo', 'skill/demo', 'mcp/example'], outputs: [{ path: 'user/skills/demo', mode: 'symlink', target: '/library/demo' }] }
it('一次读取聚合两级引用、去重并区分 Copy 与 Symlink', async () => {
  const readResourceUsage = vi.fn(async () => ({ ok: true as const, value: { pluginConfigs: [], incomplete: false, locks: [user, user, { ...user, scope: 'project' as const, path: '/project', projectId: 'id', projectName: 'Demo', outputs: [{ path: 'project/skills/demo', mode: 'copy' as const, target: null }] }] } }))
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
  const result = await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { pluginConfigs: [], incomplete: false, locks: [{ ...user, outputs: [] }] } }) }, adapters)
  expect(result.ok && result.value.incomplete).toBe(true)
  expect(result.ok && result.value.byResourceId['skill/demo'][0].skillMode).toBeUndefined()
})
it('保留部分读取标记和整体技术失败', async () => {
  expect(await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { pluginConfigs: [], incomplete: true, locks: [] } }) }, adapters)).toMatchObject({ ok: true, value: { incomplete: true } })
  expect(await loadResourceUsage({ readResourceUsage: async () => { throw new Error() } }, adapters)).toMatchObject({ ok: false, error: { code: 'operationFailed' } })
})

it('复用 Claude 与 Codex Adapter 解析两级 Skill 输出路径', async () => {
  const { ClaudeAdapter } = await import('../adapters/claude/adapter')
  const { CodexAdapter } = await import('../adapters/codex/adapter')
  const registered = [new ClaudeAdapter(), new CodexAdapter()]
  const registry: AdapterRegistry = { get: id => registered.find(adapter => adapter.agentId === id), has: id => registered.some(adapter => adapter.agentId === id) }
  const locks: ResourceUsageLock[] = registered.flatMap(adapter => (['user', 'project'] as const).map(scope => ({ ...user, agentId: adapter.agentId, scope, outputs: [{ path: `.${adapter.agentId}/skills/demo`, mode: 'copy', target: null }] })))
  const result = await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { pluginConfigs: [], incomplete: false, locks } }) }, registry)
  expect(result.ok && result.value.incomplete).toBe(false)
  expect(result.ok && result.value.byResourceId['skill/demo']).toHaveLength(4)
})


it('两种 Adapter 均统计两级显式配置，包含禁用及未知开关值，忽略 Lock 插件记录', async () => {
  const { createAdapterRegistry } = await import('../app/adapter-registry')
  const plugins = ['claude', 'codex'].flatMap(agent => ['on', 'off', 'unknown'].map(name => ({ id: `plugin/${agent}/${name}`, kind: 'plugin' as const, name, path: `/library/${agent}/${name}`, tags: [], description: '', estimatedTokens: 0 })))
  const configs = ['claude', 'codex'].flatMap(agent => (['user', 'project'] as const).map(scope => ({
    scope, agentId: agent as 'claude' | 'codex', path: scope === 'user' ? '/home' : '/project', projectId: scope === 'project' ? 'id' : null, projectName: scope === 'project' ? 'Demo' : null, readFailed: false,
    file: { path: `.${agent}/${agent === 'claude' ? 'settings.json' : 'config.toml'}`, hash: 'snapshot', bytes: [...new TextEncoder().encode(agent === 'claude' ? '{"enabledPlugins":{"on@market":true,"off@market":false,"unknown@market":"true"}}' : '[plugins."on@market"]\nenabled=true\n[plugins."off@market"]\nenabled=false\n[plugins."unknown@market"]\nname="unknown"')] },
  })))
  const result = await loadResourceUsage({
    readResourceUsage: async () => ({ ok: true, value: { locks: [{ ...user, resourceIds: ['plugin/claude/off'] }], pluginConfigs: [...configs, configs[0]], incomplete: false } }),
    readLibrary: async () => ({ ok: true, value: { resources: plugins, unavailableCount: 0 } }),
    readPluginSource: async id => ({ ok: true, value: { agentId: id.split('/')[1] as 'claude' | 'codex', identifier: `${id.split('/')[2]}@market` } }),
  }, createAdapterRegistry())
  expect(result.ok).toBe(true)
  if (!result.ok) return
  for (const agent of ['claude', 'codex']) {
    expect(result.value.byResourceId[`plugin/${agent}/on`]).toHaveLength(2)
    expect(result.value.byResourceId[`plugin/${agent}/off`]).toHaveLength(2)
    expect(result.value.byResourceId[`plugin/${agent}/unknown`]).toHaveLength(2)
  }
  expect(result.value.incomplete).toBe(false)
  expect(result.value.issues).toEqual([])
})

it('文件缺失正常为空，格式错误及读取失败保留原因，重复调用读取新状态', async () => {
  const { createAdapterRegistry } = await import('../app/adapter-registry')
  const config = { scope: 'project' as const, agentId: 'claude' as const, path: '/project', projectId: 'id', projectName: 'Demo', readFailed: false, file: { path: '.claude/settings.json', hash: null as string | null, bytes: null as number[] | null } }
  const gateway = { readResourceUsage: vi.fn(async () => ({ ok: true as const, value: { locks: [], pluginConfigs: [config], incomplete: false } })), readLibrary: async () => ({ ok: true as const, value: { resources: [], unavailableCount: 0 } }) }
  const adapters = createAdapterRegistry()
  expect(await loadResourceUsage(gateway, adapters)).toMatchObject({ ok: true, value: { incomplete: false, byResourceId: {}, issues: [] } })
  config.file = { ...config.file, hash: 'bad', bytes: [...new TextEncoder().encode('{bad')] }
  expect(await loadResourceUsage(gateway, adapters)).toMatchObject({ ok: true, value: { incomplete: true, issues: [{ reason: 'invalidConfiguration' }] } })
  config.readFailed = true
  expect(await loadResourceUsage(gateway, adapters)).toMatchObject({ ok: true, value: { incomplete: true, issues: [{ reason: 'readFailed' }] } })
  expect(gateway.readResourceUsage).toHaveBeenCalledTimes(3)
})

it('两级Lock仅统计Skill和MCP，不为Instruction或其他类型生成使用索引', async () => {
  const locks = (['user', 'project'] as const).map(scope => ({ ...user, scope, path: scope === 'user' ? '/home/demo' : '/project', resourceIds: ['instruction/demo', 'preset/demo', 'plugin/claude/demo', 'skill/demo', 'mcp/example'], outputs: [{ path: `${scope}/skills/demo`, mode: 'copy' as const, target: null }] }))
  const result = await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { locks, pluginConfigs: [], incomplete: false } }) }, adapters)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(Object.keys(result.value.byResourceId).sort()).toEqual(['mcp/example', 'skill/demo'])
  expect(result.value.byResourceId['skill/demo']).toHaveLength(2)
  expect(result.value.byResourceId['mcp/example']).toHaveLength(2)
  expect(result.value.incomplete).toBe(false)
})

it('共享引用使用独立归属与输出映射，不展开成 Agent 引用', async () => {
  const lock: ResourceUsageLock = { scope: 'shared', agentId: 'agentsSharedSkills', path: '/home/.agents/skills', projectId: null, projectName: null, resourceIds: ['skill/demo'], outputs: [{ resourceId: 'skill/demo', path: '.agents/skills/demo', mode: 'symlink', target: '.ageneat/library/skills/demo' }] }
  const result = await loadResourceUsage({ readResourceUsage: async () => ({ ok: true, value: { locks: [lock], pluginConfigs: [], incomplete: false } }) }, adapters)
  expect(result.ok && result.value.incomplete).toBe(false)
  expect(result.ok && result.value.byResourceId['skill/demo']).toEqual([{ scope: 'shared', agentId: 'agentsSharedSkills', path: '/home/.agents/skills', projectId: null, projectName: null, skillMode: 'symlink', target: '.ageneat/library/skills/demo' }])
})
