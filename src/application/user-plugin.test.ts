import { expect, it, vi } from 'vitest'
import { parse } from 'smol-toml'
import { createAdapterRegistry } from '../app/adapter-registry'
import { applyUserPluginUpdate, createUserPluginServices, type UserPluginGateway, type UserPluginConfiguration } from './user-plugin'
import type { NativeScannedFile } from '../contracts/native-scan'
const encode = (text: string) => [...new TextEncoder().encode(text)]
const scanned = (sourcePath: string, content: string): NativeScannedFile => ({ sourcePath, resolvedPath: sourcePath, content, sizeBytes: content.length })
function fixture(agent: 'claude' | 'codex') {
  const configRoot = `/home/demo/.${agent}`
  const path = agent === 'claude' ? '.claude/settings.json' : '.codex/config.toml'
  const content = agent === 'claude' ? '{"enabledPlugins":{"demo@market":false},"other":42}' : '[plugins."demo@market"]\nenabled = false\n[mcp_servers.keep]\ncommand="keep"\n'
  const snapshot: UserPluginConfiguration = { home: '/home/demo', configRoot, file: { path, hash: 'first', bytes: encode(content) } }
  const files = [scanned(`${snapshot.home}/${path}`, content), scanned(`${configRoot}/plugins/cache/market/demo/1/.${agent}-plugin/plugin.json`, '{"name":"demo"}')]
  if (agent === 'claude') files.push(scanned(`${configRoot}/plugins/installed_plugins.json`, JSON.stringify({ plugins: { 'demo@market': [{ scope: 'user', installPath: `${configRoot}/plugins/cache/market/demo/1` }], 'not-configured@market': [{scope:'user',installPath:`${configRoot}/plugins/cache/market/not-configured/1`}] } })))
  const gateway: UserPluginGateway = {
    readUserPluginConfiguration: vi.fn(async () => ({ ok: true as const, value: structuredClone(snapshot) })),
    scanUserResources: vi.fn(async () => ({ ok: true as const, value: { files, rootAvailable: true, skippedPaths: [] } })),
    writeUserPlugin: vi.fn(async request => { snapshot.file = { ...request.file, hash: `${snapshot.file.hash}-saved` }; return { ok: true as const, value: undefined } }),
  }
  return { snapshot, files, gateway, services: createUserPluginServices(agent, createAdapterRegistry(), gateway) }
}
for (const agent of ['claude', 'codex'] as const) {
  it(`${agent}: 原生配置决定列表，复用验证结果，关闭状态也允许启用`, async () => {
    const { services, gateway } = fixture(agent)
    const result = await services.loadUserPlugins()
    if (!result.ok) throw Error('Load failed')
    expect(result.value.plugins).toHaveLength(1)
    expect(result.value.plugins[0]).toMatchObject({ name: 'demo', enabled: false, validation: { passed: true } })
    vi.mocked(gateway.scanUserResources).mockClear()
    vi.mocked(gateway.readUserPluginConfiguration!).mockClear()
    const changed = await services.setUserPluginEnabled(result.value.plugins[0], true)
    expect(changed.ok).toBe(true)
    expect(gateway.scanUserResources).not.toHaveBeenCalled()
    expect(gateway.readUserPluginConfiguration).toHaveBeenCalledTimes(2)
    if (!changed.ok) throw Error('Write failed')
    const updated = applyUserPluginUpdate(result.value, changed.value)
    expect(updated.plugins[0]).toMatchObject({ hash: 'first-saved', enabled: true, validation: { configuration: { status: 'enabled' } } })
    expect((await services.setUserPluginEnabled(updated.plugins[0], false)).ok).toBe(true)
    expect(gateway.scanUserResources).not.toHaveBeenCalled()
    const request = vi.mocked(gateway.writeUserPlugin!).mock.calls[0][0]
    expect(request).toMatchObject({ path: '', agentId: agent, identifier: 'demo@market', expectedHash: 'first' })
    const content = new TextDecoder().decode(new Uint8Array(request.file.bytes!))
    expect(agent === 'claude' ? JSON.parse(content) : parse(content)).toEqual(agent === 'claude' ? { enabledPlugins: { 'demo@market': true }, other: 42 } : { plugins: { 'demo@market': { enabled: true } }, mcp_servers: { keep: { command: 'keep' } } })
  })
  it(`${agent}: 外部删除或修改后刷新无旧条目，旧开关不能写回`, async () => {
    const { services, snapshot, gateway } = fixture(agent)
    const result = await services.loadUserPlugins()
    if (!result.ok) throw Error('Load failed')
    snapshot.file = { ...snapshot.file, hash: null, bytes: null }
    expect(await services.loadUserPlugins()).toMatchObject({ ok: true as const, value: { plugins: [], incomplete: false } })
    expect((await services.setUserPluginEnabled(result.value.plugins[0], true)).ok).toBe(false)
    expect(gateway.writeUserPlugin).not.toHaveBeenCalled()
  })
  it(`${agent}: 安装验证失败保留条目但拒绝修改`, async () => {
    const { services, files, gateway } = fixture(agent)
    files.splice(1, 1)
    const result = await services.loadUserPlugins()
    if (!result.ok) throw Error('Load failed')
    expect(result.value.plugins[0].validation.passed).toBe(false)
    expect((await services.setUserPluginEnabled(result.value.plugins[0], true)).ok).toBe(false)
    expect(gateway.writeUserPlugin).not.toHaveBeenCalled()
  })
}
it('读取失败原样返回，校验期间配置变化拒绝使用混合快照', async () => {
  const { gateway, services, snapshot } = fixture('codex')
  vi.mocked(gateway.scanUserResources).mockImplementation(async () => {
    snapshot.file.hash = 'changed'
    return { ok: true as const, value: { files: [], rootAvailable: true, skippedPaths: [] } }
  })
  expect(await services.loadUserPlugins()).toMatchObject({ ok: false, error: { code: 'preconditionFailed' } })
  vi.mocked(gateway.readUserPluginConfiguration!).mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: {} } })
  expect(await services.loadUserPlugins()).toMatchObject({ ok: false, error: { code: 'operationFailed' } })
})

it('配置被外部修改时拒绝写入；保存后读取失败不返回确认状态', async () => {
  const { services, snapshot, gateway } = fixture('codex')
  const loaded = await services.loadUserPlugins()
  if (!loaded.ok) throw Error('Load failed')
  snapshot.file.hash = 'external'
  expect(await services.setUserPluginEnabled(loaded.value.plugins[0], true)).toMatchObject({ ok: false, error: { code: 'preconditionFailed' } })
  expect(gateway.writeUserPlugin).not.toHaveBeenCalled()
  snapshot.file.hash = 'first'
  vi.mocked(gateway.writeUserPlugin!).mockImplementation(async () => {
    vi.mocked(gateway.readUserPluginConfiguration!).mockResolvedValue({ ok: false, error: { code: 'operationFailed', params: {} } })
    return { ok: true, value: undefined }
  })
  expect(await services.setUserPluginEnabled(loaded.value.plugins[0], true)).toMatchObject({ ok: false, error: { code: 'operationFailed' } })
})
it('保存后出现外部改动时不确认成功；更新同步所有行的文件基准', async () => {
  const { services, gateway } = fixture('codex')
  const loaded = await services.loadUserPlugins()
  if (!loaded.ok) throw Error('Load failed')
  vi.mocked(gateway.writeUserPlugin!).mockResolvedValue({ ok: true, value: undefined })
  expect(await services.setUserPluginEnabled(loaded.value.plugins[0], true)).toMatchObject({ ok: false, error: { code: 'preconditionFailed' } })
  const second = { ...loaded.value.plugins[0], identifier: 'other@market' }
  const result = applyUserPluginUpdate({ ...loaded.value, plugins: [...loaded.value.plugins, second] }, { identifier: 'demo@market', enabled: true, hash: 'new' })
  expect(result.plugins.map(item => item.hash)).toEqual(['new', 'new'])
  expect(result.plugins[1].validation).toEqual(second.validation)
})

it('用户级只读插件保留真实状态，拒绝直接调用启停', async () => {
  const { gateway } = fixture('codex')
  const { emptyResourcePolicies } = await import('./resource-policy')
  const services = createUserPluginServices('codex', createAdapterRegistry(), gateway, { ...emptyResourcePolicies, builtIn: { ...emptyResourcePolicies.builtIn, topRules: [{ agentId: 'codex', kind: 'plugin', resourceId: 'plugin:demo@market', access: 'readOnly' }] } })
  const result = await services.loadUserPlugins()
  expect(result).toMatchObject({ ok: true, value: { plugins: [{ identifier: 'demo@market', enabled: false, readOnly: true }] } })
  if (!result.ok) throw Error('Load failed')
  expect((await services.setUserPluginEnabled(result.value.plugins[0], true)).ok).toBe(false)
  expect(gateway.writeUserPlugin).not.toHaveBeenCalled()
})

it('Pi 用户级展示禁用 Package 与启用 Extension，并只读取清单', async () => {
  const configRoot = '/home/demo/.pi/agent'
  const content = JSON.stringify({ packages: [{ source: 'npm:demo', extensions: [], skills: [], prompts: [], themes: [] }], extensions: ['learning/hello.ts'], theme: 'keep' })
  const snapshot: UserPluginConfiguration = { home: '/home/demo', configRoot, file: { path: '.pi/agent/settings.json', hash: 'first', bytes: encode(content) } }
  const files = [scanned(`${configRoot}/settings.json`, content), scanned(`${configRoot}/npm/node_modules/demo/package.json`, '{"name":"demo"}'), scanned(`${configRoot}/learning/hello.ts`, 'export default () => {}')]
  const gateway: UserPluginGateway = {
    readUserPluginConfiguration: vi.fn(async () => ({ ok: true as const, value: snapshot })),
    scanUserResources: vi.fn(async () => ({ ok: true as const, value: { files, rootAvailable: true, skippedPaths: [] } })),
  }
  const services = createUserPluginServices('pi', createAdapterRegistry(), gateway)
  const result = await services.loadUserPlugins()
  expect(result).toMatchObject({ ok: true, value: { incomplete: false, plugins: [
    { name: 'demo', enabled: false, validation: { passed: true, configuration: { status: 'disabled' } } },
    { name: 'hello.ts', enabled: true, validation: { passed: true } },
  ] } })
  expect(vi.mocked(gateway.scanUserResources).mock.calls[1][0].relativePaths).toEqual(['.pi/agent/npm/node_modules/demo/package.json', '.pi/agent/learning/hello.ts'])
  files[1].content = '{"name":"wrong-package"}'
  expect(await services.loadUserPlugins()).toMatchObject({ ok: true, value: { plugins: [{ validation: { passed: false, installationCheck: { reason: 'identityMismatch' } } }, {}] } })
  files.splice(1, 1)
  expect(await services.loadUserPlugins()).toMatchObject({ ok: true, value: { plugins: [{ validation: { passed: false, installationCheck: { reason: 'missingFiles' } } }, {}] } })
})

it.each(['claude', 'codex'] as const)('%s: 自动入库复用 Overview 快照，不增加扫描；后台发现失败不影响展示', async agent => {
  const { gateway, files } = fixture(agent)
  files.push(scanned(`/home/demo/.${agent}/plugins/cache/market/demo/1/skills/example/SKILL.md`, '# Example'))
  const adapters = createAdapterRegistry()
  const discovered = vi.fn()
  const services = createUserPluginServices(agent, adapters, gateway, undefined, discovered)
  expect((await services.loadUserPlugins()).ok).toBe(true)
  expect(discovered).toHaveBeenCalledTimes(1)
  const [report, overview] = discovered.mock.calls[0]
  const intent = adapters.get(agent)!.createResourceOrganizePreparationRequest(report, ['plugin'], 'libraryOnly')
  expect(intent.plugins.some(item => item.identifier === overview.plugins[0].identifier)).toBe(true)
  const calls = vi.mocked(gateway.scanUserResources).mock.calls.length
  vi.mocked(gateway.scanUserResources).mockClear()
  discovered.mockImplementation(() => { throw Error('background failed') })
  expect((await services.loadUserPlugins()).ok).toBe(true)
  expect(gateway.scanUserResources).toHaveBeenCalledTimes(calls)
})

it('Pi: 包和独立扩展复用同一配置快照，发现身份与 Overview 一致', async () => {
  const home = '/Users/test'
  const content = JSON.stringify({ packages: ['npm:demo'], extensions: ['learning/hello.ts'] })
  const files = [scanned(`${home}/.pi/agent/settings.json`, content), scanned(`${home}/.pi/agent/npm/node_modules/demo/package.json`, '{"name":"demo"}'), scanned(`${home}/.pi/agent/learning/hello.ts`, 'export default () => {}')]
  const gateway: UserPluginGateway = {
    readUserPluginConfiguration: async () => ({ ok: true, value: { home, configRoot: `${home}/.pi/agent`, file: { path: '.pi/agent/settings.json', hash: 'first', bytes: encode(content) } } }),
    scanUserResources: vi.fn(async () => ({ ok: true as const, value: { rootAvailable: true, files, skippedPaths: [] } })),
  }
  const adapters = createAdapterRegistry(), discovered = vi.fn()
  const services = createUserPluginServices('pi', adapters, gateway, undefined, discovered)
  expect((await services.loadUserPlugins()).ok).toBe(true)
  const [report, overview] = discovered.mock.calls[0]
  const intent = adapters.get('pi')!.createResourceOrganizePreparationRequest(report, ['plugin'], 'libraryOnly')
  expect(intent.plugins.map(item => item.identifier).sort()).toEqual(overview.plugins.map((item: { identifier: string }) => item.identifier).sort())
  expect(intent.plugins).toHaveLength(2)
})
