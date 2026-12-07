import { describe, expect, it, vi } from 'vitest'
import { createAgentApiSettings } from './agent-api-settings'
import { PiAdapter } from '../adapters/pi/adapter'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import { CodexAdapter } from '../adapters/codex/adapter'
import type { ApiKeySummary } from '../contracts/api-key-registry'
const adapters = [new ClaudeAdapter(), new CodexAdapter(), new PiAdapter()]
const registry = { get: (id: string) => adapters.find(a => a.agentId === id), has: (id: string) => adapters.some(a => a.agentId === id) }
const key: ApiKeySummary = { recordId: 'demo', displayName: 'Demo', serviceId: 'deepseek-payg', providerId: 'deepseek', maskedValue: '••••', note: '', usages: [] }
const fixture = () => {
  const gateway = { fetchNativeModelCatalog: vi.fn().mockResolvedValue({ok:true,value:{source:'official',hash:'a'.repeat(64),modelIds:['deepseek-v4-pro']}}), readLibraryUiState: vi.fn().mockResolvedValue({ok:true,value:{pinnedResourceIds:['apiKey/demo']}}), prepareAgentApiSettings: vi.fn().mockResolvedValue({ok:true,value:{token:'preview',needsConfirmation:false,path:'.claude/settings.json',removed:'{}',written:'{}'}}), readAgentApiSettings: vi.fn().mockResolvedValue({ ok: true, value: { slots: [], activeId: null, revision: 'r', archivedIds: [] } }), changeAgentApiSettings: vi.fn().mockResolvedValue({ ok: true, value: {} }), listApiKeys: vi.fn().mockResolvedValue({ ok: true, value: [key] }), readApiKeyValue: vi.fn().mockResolvedValue({ ok: true, value: 'test-secret' }), fetchApiModels: vi.fn().mockResolvedValue({ ok: true, value: [{ id: 'deepseek-flash', name: 'Flash' }] }) }
  return { gateway, service: createAgentApiSettings(registry, gateway) }
}
describe('用户级 API 槽位服务', () => {
  it('进入页面只读状态与掩码清单，不读取密钥或调用模型接口', async () => {
    const {gateway,service}=fixture()
    expect(await service.load('claude')).toMatchObject({ ok:true,value:{ settings:{activeId:null},keys:[key] } })
    expect(gateway.readApiKeyValue).not.toHaveBeenCalled(); expect(gateway.fetchApiModels).not.toHaveBeenCalled()
    expect(service.setup('claude')?.officialLogin).toBe(true)
  })
  it('替换槽位传递原 ID，新服务映射由 Adapter 解析，命令不携带密钥', async () => {
    const {gateway,service}=fixture()
    await service.apply('claude','r',{agentId:'claude',scope:'user',resourceId:'apiKey/demo',serviceId:'deepseek-payg'},'slot-1',{sonnet:'Daily'})
    expect(gateway.changeAgentApiSettings).toHaveBeenCalledWith('claude','r',expect.objectContaining({kind:'apply',slotId:'slot-1',displayNames:expect.objectContaining({sonnet:'Daily',opus:'deepseek-v4-pro[1m]'}),request:expect.objectContaining({model:'deepseek-flash',roles:expect.objectContaining({opus:'deepseek-v4-pro'})})}), 'preview', undefined)
    expect(gateway.readApiKeyValue).not.toHaveBeenCalled()
  })
  it('拒绝不支持的 Key 与项目级调用', async () => {
    const {gateway,service}=fixture()
    expect(service.eligible('codex',{...key,serviceId:'unknown'})).toBe(false)
    expect(await service.apply('codex','r',{agentId:'codex',scope:'project',projectPath:'/tmp',resourceId:'apiKey/demo',serviceId:'deepseek-payg'})).toMatchObject({ok:false})
    expect(gateway.changeAgentApiSettings).not.toHaveBeenCalled()
  })
  it('仅 Fetch 时读取所选 Key，凭据读取失败不发请求', async () => {
    const {gateway,service}=fixture()
    await service.fetchModels(key)
    expect(gateway.fetchApiModels).toHaveBeenCalledWith({serviceId:'deepseek-payg',value:'test-secret'})
    gateway.fetchApiModels.mockClear();gateway.readApiKeyValue.mockResolvedValue({ok:false,error:{code:'notFound',params:{}}})
    expect(await service.fetchModels(key)).toMatchObject({ok:false});expect(gateway.fetchApiModels).not.toHaveBeenCalled()
  })
})

it('首次修改取消确认不写入，确认后携带预览凭证', async () => {
  const { gateway, service } = fixture()
  gateway.prepareAgentApiSettings.mockResolvedValue({ok:true,value:{token:'exact-preview',needsConfirmation:true,removed:'{}',written:'{}'}})
  const confirm = vi.fn().mockResolvedValue(false)
  expect(await service.official('claude','r',confirm)).toEqual({ok:true,value:null})
  expect(gateway.changeAgentApiSettings).not.toHaveBeenCalled()
  confirm.mockResolvedValue(true)
  await service.official('claude','r',confirm)
  expect(gateway.changeAgentApiSettings).toHaveBeenCalledWith('claude','r',{kind:'official'},'exact-preview', undefined)
})
it('预览失败不执行写入，已有受管配置不弹确认', async () => {
  const { gateway, service } = fixture()
  const confirm = vi.fn()
  await service.official('codex','r',confirm)
  expect(confirm).not.toHaveBeenCalled()
  gateway.changeAgentApiSettings.mockClear()
  gateway.prepareAgentApiSettings.mockResolvedValue({ok:false,error:{code:'operationFailed',params:{}}})
  expect(await service.official('codex','r',confirm)).toMatchObject({ok:false})
  expect(gateway.changeAgentApiSettings).not.toHaveBeenCalled()
})

it('Choose API 复用 Library 置顶记录', async () => {
  const { gateway, service } = fixture()
  expect(await service.loadPins()).toMatchObject({ok:true,value:{pinnedResourceIds:['apiKey/demo']}})
  expect(gateway.readLibraryUiState).toHaveBeenCalledOnce()
})

it('显示名默认跟随模型上下文，短窗口及未知模型不加标记', async () => {
  const { service, gateway } = fixture()
  expect(service.defaultDisplayName('claude', 'deepseek-payg', 'deepseek-flash')).toBe('deepseek-flash[1m]')
  expect(service.defaultDisplayName('claude', 'kimi-payg-china', 'kimi-k2.6')).toBe('kimi-k2.6')
  expect(service.defaultDisplayName('claude', 'deepseek-payg', 'unknown')).toBe('unknown')
  await service.apply('claude', 'r', { agentId:'claude', scope:'user', resourceId:'apiKey/demo', serviceId:'deepseek-payg' })
  expect(gateway.changeAgentApiSettings).toHaveBeenCalledWith('claude', 'r', expect.objectContaining({ displayNames: expect.objectContaining({sonnet:'deepseek-flash[1m]', opus:'deepseek-v4-pro[1m]'}) }), 'preview', undefined)
})

it('Codex 预设不包含高速版，勾选清单随槽位写入', async () => {
  const { service, gateway } = fixture()
  const setup = service.setup('codex')!
  expect(setup.supportsModelCatalog).toBe(true)
  for (const preset of Object.values(setup.services).filter(preset => preset.supportsModelCatalog !== false)) {
    expect(preset.catalogModels).toContain(preset.defaultModel)
    expect(preset.catalogModels?.some(id => id.includes('highspeed'))).toBe(false)
  }
  expect(service.catalogOptions('codex', key)).toEqual([
    { id: 'deepseek-flash', effortLevels: ['low', 'high', 'max'] },
    { id: 'deepseek-v4-pro', effortLevels: ['low', 'high', 'max'] },
  ])
  await service.apply('codex', 'r', { agentId: 'codex', scope: 'user', resourceId: 'apiKey/demo', serviceId: 'deepseek-payg', model: 'deepseek-v4-pro', catalogModels: ['deepseek-v4-pro'] })
  expect(gateway.prepareAgentApiSettings).toHaveBeenCalledWith('codex', 'r', expect.objectContaining({ request: expect.objectContaining({ catalogModels: ['deepseek-v4-pro'], model: 'deepseek-v4-pro' }) }), undefined)
  gateway.prepareAgentApiSettings.mockClear()
  expect(await service.apply('codex', 'r', { agentId: 'codex', scope: 'user', resourceId: 'apiKey/demo', serviceId: 'deepseek-payg', model: 'deepseek-flash', catalogModels: ['deepseek-v4-pro'] })).toMatchObject({ ok: false })
  expect(gateway.prepareAgentApiSettings).not.toHaveBeenCalled()
})

it('项目级复用写入与确认流程，并把目标项目传给读取和删除', async () => {
  const {service,gateway} = fixture()
  expect(service.supportsProject('claude')).toBe(true)
  expect(service.supportsProject('codex')).toBe(false)
  expect(service.eligible('codex', key, '/project')).toBe(false)
  await service.load('claude', '/project')
  expect(gateway.readAgentApiSettings).toHaveBeenCalledWith('claude', '/project')
  await service.apply('claude', 'r', {agentId:'claude',scope:'project',projectPath:'/project',resourceId:'apiKey/demo',serviceId:'deepseek-payg'})
  expect(gateway.changeAgentApiSettings).toHaveBeenCalledWith('claude','r',expect.objectContaining({request:expect.objectContaining({scope:'project',projectPath:'/project'})}),'preview','/project')
  await service.remove('claude', 'r', 'slot', '/project')
  expect(gateway.changeAgentApiSettings).toHaveBeenLastCalledWith('claude','r',{kind:'remove',slotId:'slot'},undefined,'/project')
})

it('新增服务按真实协议筛选，动态模型不强制套用静态目录', async () => {
  const { service, gateway } = fixture()
  for (const [providerId, agent] of [['openai', 'codex'], ['xai', 'codex'], ['anthropic', 'claude']]) {
    const entry = { ...key, providerId, serviceId: `${providerId}-payg` }
    expect(service.eligible(agent, entry)).toBe(true)
    expect(service.eligible(agent === 'codex' ? 'claude' : 'codex', entry)).toBe(false)
  }
  expect(service.eligible('codex', { ...key, providerId: 'google', serviceId: 'google-payg' })).toBe(false)
  await service.apply('codex', 'r', { agentId: 'codex', scope: 'user', resourceId: 'apiKey/demo', serviceId: 'openai-payg', model: 'gpt-current' })
  expect(gateway.prepareAgentApiSettings).toHaveBeenCalledWith('codex', 'r', expect.objectContaining({ request: expect.objectContaining({ model: 'gpt-current', protocol: 'openaiResponses' }) }), undefined)
})

it('官方模式只在应用时获取目录，使用校验快照，不读取密钥', async () => {
  const { gateway, service } = fixture()
  expect(service.setup('piAgent')?.services['deepseek-payg'].officialCatalog).toBe(true)
  expect(service.setup('piAgent')?.services['qwen-payg-china'].officialCatalog).toBe(false)
  expect(gateway.fetchNativeModelCatalog).not.toHaveBeenCalled()
  const status = vi.fn()
  expect(await service.apply('piAgent','r',{agentId:'piAgent',scope:'user',resourceId:'apiKey/demo',serviceId:'deepseek-payg',adaptationMode:'official'},undefined,{},undefined,status)).toMatchObject({ok:true})
  expect(gateway.prepareAgentApiSettings).toHaveBeenCalledWith('piAgent','r',expect.objectContaining({request:expect.objectContaining({nativeCatalogHash:'a'.repeat(64),model:'deepseek-v4-pro',protocol:'openaiChat'})}),undefined)
  expect(status).toHaveBeenCalledWith(expect.objectContaining({source:'official'}))
  expect(gateway.readApiKeyValue).not.toHaveBeenCalled()
})
it('目录失败无缓存时用 Models.dev 补全，资料不足不写入', async () => {
  const { gateway, service } = fixture()
  gateway.fetchNativeModelCatalog.mockResolvedValue({ok:true,value:{source:'missing',modelIds:[],failure:'timeout'}})
  const status=vi.fn()
  const input={agentId:'piAgent',scope:'user' as const,resourceId:'apiKey/demo',serviceId:'deepseek-payg',adaptationMode:'official' as const}
  expect(await service.apply('piAgent','r',input,undefined,{},undefined,status)).toMatchObject({ok:true})
  expect(status).toHaveBeenCalledWith(expect.objectContaining({failure:'timeout'}))
  expect(gateway.prepareAgentApiSettings.mock.calls[0][2].request.inlineModels[0]).toMatchObject({contextWindow:1048576})
  gateway.prepareAgentApiSettings.mockClear()
  expect(await service.apply('piAgent','r',{...input,model:'unknown',catalogModels:['unknown']})).toMatchObject({ok:false})
  expect(gateway.prepareAgentApiSettings).not.toHaveBeenCalled()
})
it('自定义不获取目录，不支持的服务拒绝官方模式', async () => {
  const {gateway,service}=fixture()
  const input={agentId:'piAgent',scope:'user' as const,resourceId:'apiKey/demo',serviceId:'deepseek-payg'}
  await service.apply('piAgent','r',{...input,adaptationMode:'custom'})
  expect(gateway.fetchNativeModelCatalog).not.toHaveBeenCalled()
  expect(await service.apply('piAgent','r',{...input,serviceId:'qwen-payg-china',adaptationMode:'official'})).toMatchObject({ok:false})
  expect(gateway.fetchNativeModelCatalog).not.toHaveBeenCalled()
})

it('官方下载前先提供只读预览，下载后重新准备最终写入', async () => {
  const { gateway, service } = fixture()
  const initial = vi.fn(() => { expect(gateway.fetchNativeModelCatalog).not.toHaveBeenCalled() })
  await service.apply('piAgent','r',{agentId:'piAgent',scope:'user',resourceId:'apiKey/demo',serviceId:'deepseek-payg',adaptationMode:'official'},undefined,{},undefined,undefined,initial)
  expect(initial).toHaveBeenCalledOnce()
  expect(gateway.prepareAgentApiSettings.mock.calls[0][2]).toEqual({kind:'catalogPreview',resourceId:'apiKey/demo',serviceId:'deepseek-payg'})
  expect(gateway.prepareAgentApiSettings.mock.calls[1][2]).toMatchObject({kind:'apply',request:{nativeCatalogHash:'a'.repeat(64)}})
})
