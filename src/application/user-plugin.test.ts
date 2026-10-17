import { expect, it, vi } from 'vitest'
import { parse } from 'smol-toml'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createUserPluginServices, type UserPluginGateway, type UserPluginConfiguration } from './user-plugin'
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
    writeUserPlugin: vi.fn(async () => ({ ok: true as const, value: undefined })),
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
    expect((await services.setUserPluginEnabled(result.value.plugins[0], true)).ok).toBe(true)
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
