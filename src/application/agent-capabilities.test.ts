import { expect, it, vi } from 'vitest'
import { agentConfig } from '../app/agent-config'
import { AdapterRegistry } from '../app/adapter-registry'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import { PiAdapter } from '../adapters/pi/adapter'
import { apiScopes, resourceCapability, scopeImportRules } from './agent-capabilities'
import { parseAgentConfig } from './agent-ui-policy'
import { createConfigurationWriteServices } from './project-write'
import { createProjectAutoImport } from './project-auto-import'
import { emptyResourcePolicies } from './resource-policy'

function fixture() {
  const config = structuredClone(agentConfig)
  config.agents.pi!.resources.project = { instruction: {}, skill: {} }
  const registry = new AdapterRegistry(config)
  registry.register(new PiAdapter())
  return { config, registry }
}
it('用户级与项目级隔离，Hermes 尚未启用，API 与资源分开声明', () => {
  const { config } = fixture()
  expect(resourceCapability(config, 'pi', 'user', 'plugin')?.children?.toggle).toBe(true)
  expect(resourceCapability(config, 'pi', 'project', 'plugin')).toBeUndefined()
  expect(resourceCapability(config, 'hermesAgent', 'user', 'skill')).toBeUndefined()
  expect(apiScopes(config, 'claude')).toEqual(['user', 'project'])
  expect(apiScopes(config, 'codex')).toEqual(['user'])
  expect(apiScopes(config, 'pi')).toEqual(['user'])
})
it('声明不存在的子资源实现时在注册阶段拒绝', () => {
  const config = structuredClone(agentConfig)
  config.agents.claude!.resources.user!.plugin = { children: { toggle: false } }
  expect(() => new AdapterRegistry(config).register(new ClaudeAdapter())).toThrow('Missing plugin children adapter')
})
it.each([
  { resources: { project: { unknown: {} } } },
  { resources: { project: { skill: { children: { toggle: true } } } } },
  { resources: { user: { plugin: { children: { read: true, toggle: true } } } } },
  { resources: { user: { plugin: { children: {} } } } },
  { apiConfiguration: { workspace: {} } },
])('拒绝无效能力字段 %j', patch => {
  const config = structuredClone(agentConfig)
  Object.assign(config.agents.pi!, patch)
  expect(() => parseAgentConfig(config)).toThrow('Invalid agent-config')
})
it('只读 children 合法，但不声明资源不会默认开启', () => {
  const config = structuredClone(agentConfig)
  config.agents.pi!.resources.user = { plugin: { children: { toggle: false } } }
  expect(parseAgentConfig(config).agents.pi!.resources.user!.plugin!.children!.toggle).toBe(false)
  expect(resourceCapability(config, 'pi', 'user', 'skill')).toBeUndefined()
})
it('发现规则仅读取声明的资源，所有种类关闭时不创建扫描任务', async () => {
  const { config, registry } = fixture()
  const rules = { paths: { skillRoot: '.pi/skills', mcpPaths: ['.pi/settings.json'] }, discover: () => ({ candidates: [], issues: [] }) }
  expect(scopeImportRules(registry, 'pi', 'project', rules)?.paths).toEqual({ skillRoot: '.pi/skills', mcpPaths: [] })
  config.agents.pi!.resources.project = { mcp: {} }
  expect(scopeImportRules(registry, 'pi', 'project', rules)?.paths).toEqual({ skillRoot: '', mcpPaths: ['.pi/settings.json'] })
  config.agents.pi!.resources.project = {}
  const gateway = { scan: vi.fn(), readLibrary: vi.fn(), importResource: vi.fn() }
  const service = createProjectAutoImport(registry, gateway, emptyResourcePolicies, () => rules)
  service.setEnabled(true)
  await service.run('/project', 'pi')
  expect(gateway.scan).not.toHaveBeenCalled()
  expect(gateway.readLibrary).not.toHaveBeenCalled()
})
it('禁用资源在预检和执行入口均被拒绝，不调用文件端口', async () => {
  const { registry } = fixture()
  const gateway = { prepareProject: vi.fn(), applyProject: vi.fn(), pendingProject: vi.fn(), resumeProject: vi.fn() }
  const service = createConfigurationWriteServices(registry, gateway)
  const input = { path: '/project', agentId: 'pi' as const, resources: [{ resourceId: 'plugin/pi/demo' }] }
  expect(await service.prepareProject(input)).toMatchObject({ ok: false, error: { code: 'unsupported' } })
  expect(await service.applyProject({ snapshot: { input, resources: [] } } as unknown as import('../contracts/project-write').ProjectPlan)).toMatchObject({ ok: false, error: { code: 'unsupported' } })
  expect(gateway.prepareProject).not.toHaveBeenCalled()
  expect(gateway.applyProject).not.toHaveBeenCalled()
})
it('注册后 API 仅接受统一声明的作用域', () => {
  const { registry } = fixture()
  expect(registry.get('pi')!.apiConfiguration!.supportedScopes).toEqual(['user'])
  expect(() => registry.get('pi')!.apiConfiguration!.resolve({ agentId: 'pi', scope: 'project', projectPath: '/project', resourceId: 'apiKey/test', serviceId: 'deepseek-payg' })).toThrow('unsupported')
})
