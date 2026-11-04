import { expect, it, vi } from 'vitest'
import { createExistingProjectServices } from './project-existing'
import { emptyResourcePolicies } from './resource-policy'
import { createAdapterRegistry } from '../app/adapter-registry'

it('已有 MCP 发现遵守只读策略，读取失败不视为空列表', async () => {
  const inspect = vi.fn().mockResolvedValue({ ok: true, value: { lock: null, resources: [], files: [{ path: '.codex/config.toml', hash: 'hash', bytes: [...new TextEncoder().encode('[mcp_servers.node_repl]\ncommand="node"\n[mcp_servers.demo]\ncommand="demo"\n')] }] } })
  const policies = { ...emptyResourcePolicies, builtIn: { ...emptyResourcePolicies.builtIn, topRules: [{ agentId: 'codex' as const, kind: 'mcp' as const, resourceId: 'mcp:node_repl', access: 'readOnly' as const }] } }
  const service = createExistingProjectServices(createAdapterRegistry(), inspect, policies)
  const result = await service.loadExistingProjectResources('/p', 'codex')
  expect(result).toMatchObject({ ok: true, value: [{ name: 'node_repl', status: 'notInLibrary' }, { name: 'demo', status: 'notInLibrary' }] })
  inspect.mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: { reason: 'readFailed' } } })
  expect((await service.loadExistingProjectResources('/p', 'codex')).ok).toBe(false)
})

it('用户级发现使用用户配置路径并沿用只读过滤，不读取项目 MCP', async () => {
  const bytes = [...new TextEncoder().encode('{"mcpServers":{"demo":{"command":"demo"}}}')]
  const inspect = vi.fn(async () => ({ ok: true as const, value: { lock: null, resources: [], files: [{ path: '.claude.json', hash: 'user', bytes }, { path: '.mcp.json', hash: 'project', bytes: [...new TextEncoder().encode('{"mcpServers":{"other":{"command":"other"}}}')] }] } }))
  const service = createExistingProjectServices(createAdapterRegistry(), inspect, emptyResourcePolicies, 'user')
  expect(await service.loadExistingProjectResources('/home', 'claude')).toMatchObject({ ok: true, value: [{ name: 'demo', path: '.claude.json', status: 'notInLibrary' }] })
})

it('Overview 返回本次原始采集，编辑每次调用仍重新读取', async () => {
  const inspection = { lock: null, resources: [], files: [] }
  const inspect = vi.fn(async () => ({ ok: true as const, value: inspection }))
  const service = createExistingProjectServices(createAdapterRegistry(), inspect, emptyResourcePolicies)
  const overview = await service.loadExistingProjectInspection('/p', 'claude')
  expect(overview.ok && overview.value.inspection).toBe(inspection)
  expect(inspect).toHaveBeenCalledOnce()
  await service.loadExistingProjectResources('/p', 'claude')
  await service.loadExistingProjectResources('/p', 'claude')
  expect(inspect).toHaveBeenCalledTimes(3)
})
