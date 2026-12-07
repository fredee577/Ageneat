import { selectApiProtocol } from '../adapters/api-configuration'
import claudeIntegration from '../domain/providers/integrations/claude.json'
import codexIntegration from '../domain/providers/integrations/codex.json'
import { describe, expect, it, vi } from 'vitest'
import { createApiConfigurationServices } from './api-configuration'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import { CodexAdapter } from '../adapters/codex/adapter'
import boundaries from '../adapters/agent-boundaries.json'
import { apiServices } from '../domain/providers/catalog'
import type { ApiConfigurationPreview } from '../contracts/api-configuration'
const adapters = [new ClaudeAdapter(), new CodexAdapter()]
const registry = { get: (id: string) => adapters.find(a => a.agentId === id), has: (id: string) => adapters.some(a => a.agentId === id) }
const input = { agentId: 'claude', scope: 'user' as const, resourceId: 'apiKey/test', serviceId: 'deepseek-payg' }
describe('API 配置独立服务', () => {
  it('在 application 中解析规则，然后交给端口；不读取或传递密钥', async () => {
    const gateway = { prepareApiConfiguration: vi.fn().mockResolvedValue({ ok: true, value: {} }), applyApiConfiguration: vi.fn(), recoverApiConfiguration: vi.fn() }
    const service = createApiConfigurationServices(registry, gateway)
    await service.prepare(input)
    expect(gateway.prepareApiConfiguration).toHaveBeenCalledWith({ ...input, protocol: 'anthropicMessages', model: 'deepseek-flash', roles: { opus: 'deepseek-v4-pro', sonnet: 'deepseek-flash', fable: 'deepseek-v4-pro', haiku: 'deepseek-flash', subagent: 'deepseek-flash' } })
    const preview = { checksum: 'test' } as ApiConfigurationPreview
    service.apply(preview); service.recover(input)
    expect(gateway.applyApiConfiguration).toHaveBeenCalledWith(preview)
    expect(gateway.recoverApiConfiguration).toHaveBeenCalledWith(input)
  })
  it('拒绝不支持的范围和无效输入，不触发原生写入', async () => {
    const gateway = { prepareApiConfiguration: vi.fn(), applyApiConfiguration: vi.fn(), recoverApiConfiguration: vi.fn() }
    const service = createApiConfigurationServices(registry, gateway)
    expect(await service.prepare({ ...input, agentId: 'codex', scope: 'project', projectPath: '/project' })).toMatchObject({ ok: false, error: { code: 'unsupported' } })
    expect(await service.prepare({ ...input, model: '\n' })).toMatchObject({ ok: false, error: { code: 'invalidRequest' } })
    expect(await service.prepare({ ...input, roles: { arbitrary: 'value' } })).toMatchObject({ ok: false })
    expect(gateway.prepareApiConfiguration).not.toHaveBeenCalled()
  })
  for (const adapter of adapters) it(`${adapter.agentId} 服务预设、角色和原生声明一致`, () => {
    const rules = boundaries[adapter.agentId].apiConfiguration
    const integration = adapter.agentId === 'claude' ? claudeIntegration : codexIntegration
    expect(integration.supportedAuthModes.length).toBeGreaterThan(0)
    expect(new Set(integration.supportedAuthModes).size).toBe(integration.supportedAuthModes.length)
    expect(integration.supportedAuthModes.every(mode => ['officialLogin', 'apiKey'].includes(mode))).toBe(true)
    expect(integration.supportedAuthModes).toContain('apiKey')
    expect(integration.project.supportsAuthOverride).toBe(adapter.apiConfiguration.supportedScopes.includes('project'))
    expect(integration.project.supportsAuthOverride).toBe(Boolean(rules.projectPath))
    expect(new Set(integration.supportedProtocols).size).toBe(integration.supportedProtocols.length)
    expect(integration.supportedProtocols.every(protocol => Object.hasOwn(rules.protocols, protocol))).toBe(true)
    expect(Object.keys(integration.services).every(id => apiServices.some(service => service.id === id))).toBe(true)
    const protocolRules = rules.protocols as Record<string, { fields: Record<string, string[]> }>
    const roles = Object.keys(protocolRules[integration.supportedProtocols[0]!]!.fields).filter(key => !['secret', 'baseUrl', 'model', 'default', 'catalogPath'].includes(key)).sort()
    for (const service of apiServices) {
      if (!Object.hasOwn(integration.services, service.id)) { expect(() => adapter.apiConfiguration.resolve({ ...input, agentId: adapter.agentId, serviceId: service.id })).toThrow(); continue }
      const preset = adapter.apiConfiguration.setup!.services[service.id]!
      const request = adapter.apiConfiguration.resolve({ ...input, agentId: adapter.agentId, serviceId: service.id, ...(preset.defaultModel ? {} : { model: 'fetched-model', roles: Object.fromEntries(Object.keys(preset.roles).map(role => [role, 'fetched-model'])) }) })
      expect(Object.keys(request.roles).sort()).toEqual(roles)
      expect(service.endpoints[request.protocol]?.baseUrl).toMatch(/^https:\/\//)
    }
  })
  it('Claude 项目写入受支持，模型与角色可以独立指定', () => {
    const resolved = adapters[0]!.apiConfiguration.resolve({ ...input, scope: 'project', projectPath: '/workspace', model: 'custom-model', roles: { haiku: 'fast-model' } })
    expect(resolved.model).toBe('custom-model'); expect(resolved.roles.haiku).toBe('fast-model'); expect(resolved.roles.opus).toBe('deepseek-v4-pro')
  })
  it('Kimi Coding 区分高阶与日常角色，Codex 使用 Coding 专属模型 ID', () => {
    for (const serviceId of ['kimi-coding-china', 'kimi-coding-global']) {
      const claude = adapters[0]!.apiConfiguration.resolve({ ...input, serviceId })
      expect(claude.roles).toEqual({ opus: 'k3.1-pro', fable: 'k3.1-pro', sonnet: 'kimi-for-coding', haiku: 'kimi-for-coding', subagent: 'kimi-for-coding' })
      const codex = adapters[1]!.apiConfiguration.resolve({ ...input, agentId: 'codex', serviceId })
      expect(codex.model).toBe('k3.1-pro')
      expect(codex.protocol).toBe('openaiResponses')
    }
  })
})

it('协议按顺序选择共同入口，不转换协议', () => {
  expect(selectApiProtocol(['openaiResponses', 'openaiChat'], {
    openaiChat: { baseUrl: 'https://example.com' },
  })).toBe('openaiChat')
  expect(selectApiProtocol(['openaiResponses', 'openaiChat'], {
    openaiResponses: { baseUrl: 'https://example.com' },
    openaiChat: { baseUrl: 'https://example.com' },
  })).toBe('openaiResponses')
  expect(() => selectApiProtocol(['anthropicMessages'], {
    openaiChat: { baseUrl: 'https://example.com' },
  })).toThrow('unsupported')
})

it('通用推荐跨 Adapter 共享，原生目录能力不混入推荐', async () => {
  const { PiAdapter } = await import('../adapters/pi/adapter')
  const pi = new PiAdapter().apiConfiguration!
  expect(pi.setup!.modelSelection).toBe('generic')
  expect(adapters[1].apiConfiguration.setup!.modelSelection).toBe('generic')
  expect(adapters[0].apiConfiguration.setup!.modelSelection).toBe('roleMapping')
  expect(pi.setup!.services['deepseek-payg'].defaultModel).toBe(adapters[1].apiConfiguration.setup!.services['deepseek-payg'].defaultModel)
  expect(pi.setup!.supportsModelCatalog).toBe(true)
})

it('推荐不是白名单，槽位拒绝重复、超量和无效型号', () => {
  const adapter = adapters[1].apiConfiguration
  const request = { ...input, agentId: 'codex', serviceId: 'kimi-payg-china', model: 'kimi-k2.6', catalogModels: ['kimi-k2.6'] }
  expect(adapter.resolve(request).model).toBe('kimi-k2.6')
  expect(() => adapter.resolve({ ...request, catalogModels: ['kimi-k2.6', 'kimi-k2.6'] })).toThrow('invalidRequest')
  expect(() => adapter.resolve({ ...request, catalogModels: ['kimi-k2.6', 'a', 'b', 'c', 'd', 'e'] })).toThrow('invalidRequest')
  expect(() => adapter.resolve({ ...request, catalogModels: ['kimi-k2.6', '\n'] })).toThrow('invalidRequest')
})
