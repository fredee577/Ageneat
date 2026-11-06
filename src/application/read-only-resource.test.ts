import { expect, it, vi } from 'vitest'
import { loadProjectLibrary, resourcePickerResources } from './project-library'
import { presetReferences, validatePresetSelection } from './preset-workflow'
import { createProjectPluginServices } from './project-plugin'
import { createAdapterRegistry } from '../app/adapter-registry'
import { builtInResourcePolicies } from '../app/resource-policy-services'
import { agentConfig } from '../app/agent-config'
import type { LibraryResource } from '../contracts/library'

const resource: LibraryResource = { id: 'plugin/codex/browser', kind: 'plugin', name: 'browser', path: '', description: '', tags: [], estimatedTokens: 0, access: 'readOnly' }
it('只读资源不进入选择器或预设应用，拒绝保存为预设引用', () => {
  expect(resourcePickerResources(agentConfig, 'codex', [resource])).toEqual([])
  expect(presetReferences([resource]).ok).toBe(false)
  const preset = { resourceId: 'preset/test', type: 'preset' as const, agentId: 'codex' as const, name: 'test', resources: [{ resourceId: resource.id }] }
  expect(validatePresetSelection(preset, { resources: [resource], unavailableCount: 0 })).toMatchObject({ ok: false, error: { params: { reason: 'readOnlyResource' } } })
})
it('项目不应用用户级只读 Plugin 规则', async () => {
  const inspect = vi.fn().mockResolvedValue({ ok: true, value: [{ path: '.codex/config.toml', bytes: [...new TextEncoder().encode('[plugins."browser@openai-bundled"]\nenabled=true\n[plugins."demo@market"]\nenabled=false')], hash: 'h' }] })
  const write = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const services = createProjectPluginServices(createAdapterRegistry(), inspect, write, builtInResourcePolicies)
  const loaded = await services.loadProjectPlugins('/project', 'codex')
  expect(loaded.ok && loaded.value.map(item => item.identifier)).toEqual(['browser@openai-bundled', 'demo@market'])
  const result = await services.setProjectPluginEnabled('/project', 'codex', { identifier: 'browser@openai-bundled', name: 'browser', enabled: true, filePath: '.codex/config.toml', hash: 'h' }, false)
  expect(result.ok).toBe(true)
  expect(write).toHaveBeenCalledOnce()
})

it('computer-use 使用完整 Plugin 标识保护，不再匹配同名 MCP', async () => {
  const { resolveResourcePolicy } = await import('./resource-policy')
  expect(resolveResourcePolicy({ agentId: 'codex', kind: 'plugin', resourceId: 'plugin:computer-use@openai-bundled' }, builtInResourcePolicies)).toEqual({ scan: true, import: true, access: 'readOnly' })
  expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:computer-use' }, builtInResourcePolicies).access).toBe('managed')
})

it('只读保护仅适用于用户级 MCP 和 Plugin', async () => {
  const { resolveResourcePolicy } = await import('./resource-policy')
  expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:node_repl', scope: 'user' }, builtInResourcePolicies).access).toBe('readOnly')
  expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:node_repl', scope: 'project' }, builtInResourcePolicies).access).toBe('managed')
})

it('项目候选读取保留只读标记，选择器排除只读且不解析其插件来源', async () => {
  const readPluginSource = vi.fn()
  const result = await loadProjectLibrary('codex', createAdapterRegistry(), async () => ({ ok: true, value: { resources: [resource], unavailableCount: 0 } }), readPluginSource)
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.value.resources[0].access).toBe('readOnly')
  expect(resourcePickerResources(agentConfig, 'codex', result.value.resources)).toEqual([])
  expect(readPluginSource).not.toHaveBeenCalled()
})
