import { expect, it, vi } from 'vitest'
import { createExistingProjectServices } from './project-existing'
import { emptyResourcePolicies } from './resource-policy'
import { createAdapterRegistry } from '../app/adapter-registry'

it('已有 MCP 发现遵守只读策略，读取失败不视为空列表', async () => {
  const inspect = vi.fn().mockResolvedValue({ ok: true, value: { lock: null, resources: [], files: [{ path: '.codex/config.toml', hash: 'hash', bytes: [...new TextEncoder().encode('[mcp_servers.node_repl]\ncommand="node"\n[mcp_servers.demo]\ncommand="demo"\n')] }] } })
  const policies = { ...emptyResourcePolicies, builtIn: { ...emptyResourcePolicies.builtIn, topRules: [{ agentId: 'codex' as const, kind: 'mcp' as const, resourceId: 'mcp:node_repl', access: 'readOnly' as const }] } }
  const service = createExistingProjectServices(createAdapterRegistry(), inspect, policies)
  const result = await service.loadExistingProjectResources('/p', 'codex')
  expect(result).toMatchObject({ ok: true, value: [{ name: 'demo', status: 'notInLibrary' }] })
  inspect.mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: { reason: 'readFailed' } } })
  expect((await service.loadExistingProjectResources('/p', 'codex')).ok).toBe(false)
})
