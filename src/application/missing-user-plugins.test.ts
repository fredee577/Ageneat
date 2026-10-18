import { expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createUserPluginServices, type UserPluginConfiguration, type UserPluginGateway } from './user-plugin'
import { addMissingUserPlugins, missingUserPlugins } from '../adapters/claude/missing-user-plugins'
const bytes = (value: unknown) => [...new TextEncoder().encode(JSON.stringify(value))]
function fixture() {
  const home = '/home/demo'
  const configRoot = `${home}/.claude`
  const installation = `${configRoot}/plugins/cache/market/demo/1`
  const snapshot: UserPluginConfiguration = { home, configRoot, file: { path: '.claude/settings.json', hash: 'old', bytes: bytes({ env: { KEEP: 'value' }, enabledPlugins: { 'keep@market': true } }) } }
  let installed = true
  let dismissed = false
  const gateway: UserPluginGateway = {
    readUserPluginConfiguration: vi.fn(async () => ({ ok: true as const, value: structuredClone(snapshot) })),
    scanUserResources: vi.fn(async () => ({ ok: true as const, value: { rootAvailable: true, skippedPaths: [], files: [
      { sourcePath: `${configRoot}/plugins/installed_plugins.json`, resolvedPath: '', sizeBytes: 100, content: JSON.stringify({ plugins: { 'demo@market': [{ scope: 'user', installPath: installation }] } }) },
      ...(installed ? [{ sourcePath: `${installation}/.claude-plugin/plugin.json`, resolvedPath: `${installation}/.claude-plugin/plugin.json`, content: '{"name":"demo"}', sizeBytes: 15 }] : []),
    ] } })),
    readUserPluginPromptDismissed: vi.fn(async () => ({ ok: true as const, value: dismissed })),
    dismissUserPluginPrompt: vi.fn(async () => { dismissed = true; return { ok: true as const, value: undefined } }),
    addMissingUserPlugins: vi.fn(async request => { snapshot.file = { ...request.file, hash: 'new' }; return { ok: true as const, value: undefined } }),
  }
  const services = createUserPluginServices('claude', createAdapterRegistry(), gateway)
  return { gateway, services, snapshot, uninstall: () => { installed = false } }
}
it('只读发现缺失配置，确认后默认关闭且不覆盖其他配置', async () => {
  const { services, gateway, snapshot } = fixture()
  const result = await services.loadUserPlugins()
  expect(result).toMatchObject({ ok: true, value: { promptPlugins: [{ identifier: 'demo@market', name: 'demo' }] } })
  expect(gateway.addMissingUserPlugins).not.toHaveBeenCalled()
  const added = await services.addMissingUserPlugins!(['demo@market'])
  expect(added).toMatchObject({ ok: true, value: { missingPlugins: [], plugins: expect.arrayContaining([expect.objectContaining({ identifier: 'demo@market', enabled: false, validation: expect.objectContaining({ passed: true }) })]) } })
  expect(JSON.parse(new TextDecoder().decode(new Uint8Array(snapshot.file.bytes!)))).toEqual({ env: { KEEP: 'value' }, enabledPlugins: { 'keep@market': true, 'demo@market': false } })
})
it('settings 文件缺失仍能发现候选，明确确认后创建', async () => {
  const { services, snapshot, gateway } = fixture()
  snapshot.file = { ...snapshot.file, hash: null, bytes: null }
  expect(await services.loadUserPlugins()).toMatchObject({ ok: true, value: { plugins: [], promptPlugins: [{ identifier: 'demo@market' }] } })
  expect((await services.addMissingUserPlugins!(['demo@market'])).ok).toBe(true)
  expect(vi.mocked(gateway.addMissingUserPlugins!).mock.calls[0][0].expectedHash).toBeNull()
})
it('Not now 跨服务重建抑制同批提示，never 永久保存，均不写插件配置', async () => {
  const { services, gateway } = fixture()
  await services.dismissMissingUserPlugins!(['demo@market'], false)
  const again = createUserPluginServices('claude', createAdapterRegistry(), gateway)
  const result = await again.loadUserPlugins()
  expect(result.ok && result.value.promptPlugins).toBeUndefined()
  expect(gateway.dismissUserPluginPrompt).not.toHaveBeenCalled()
  expect(gateway.addMissingUserPlugins).not.toHaveBeenCalled()
  await services.dismissMissingUserPlugins!(['demo@market'], true)
  const freshSession = createUserPluginServices('claude', createAdapterRegistry(), { ...gateway })
  expect(await freshSession.loadUserPlugins()).toMatchObject({ ok: true, value: { promptPlugins: [] } })
  expect(gateway.dismissUserPluginPrompt).toHaveBeenCalledWith('claude')
  expect(gateway.addMissingUserPlugins).not.toHaveBeenCalled()
})
it('确认前重新检查安装；外部已配置则不覆盖或重复写入', async () => {
  const first = fixture()
  await first.services.loadUserPlugins()
  first.uninstall()
  expect(await first.services.addMissingUserPlugins!(['demo@market'])).toMatchObject({ ok: false, error: { code: 'preconditionFailed' } })
  expect(first.gateway.addMissingUserPlugins).not.toHaveBeenCalled()
  const second = fixture()
  await second.services.loadUserPlugins()
  second.snapshot.file = { ...second.snapshot.file, hash: 'external', bytes: bytes({ enabledPlugins: { 'demo@market': true } }) }
  expect((await second.services.addMissingUserPlugins!(['demo@market'])).ok).toBe(true)
  expect(second.gateway.addMissingUserPlugins).not.toHaveBeenCalled()
})
it('安装异常或配置无效不补齐，写入失败原样返回', async () => {
  const { services, snapshot, gateway, uninstall } = fixture()
  snapshot.file.bytes = bytes({ enabledPlugins: { 'demo@market': 'invalid' } })
  expect(await services.loadUserPlugins()).toMatchObject({ ok: true, value: { missingPlugins: [] } })
  snapshot.file.bytes = bytes({ enabledPlugins: [] })
  expect((await services.loadUserPlugins()).ok).toBe(false)
  expect(gateway.addMissingUserPlugins).not.toHaveBeenCalled()
  snapshot.file.bytes = bytes({})
  uninstall()
  expect(await services.loadUserPlugins()).toMatchObject({ ok: true, value: { missingPlugins: [] } })
  const another = fixture()
  vi.mocked(another.gateway.addMissingUserPlugins!).mockResolvedValue({ ok: false, error: { code: 'preconditionFailed', params: {} } })
  expect(await another.services.addMissingUserPlugins!(['demo@market'])).toMatchObject({ ok: false, error: { code: 'preconditionFailed' } })
})
it('仅 Claude 提供补齐能力，筛选严格要求 missingEntry', () => {
  const { gateway } = fixture()
  expect(createUserPluginServices('codex', createAdapterRegistry(), gateway).addMissingUserPlugins).toBeUndefined()
  expect(missingUserPlugins({ incomplete: false, issues: [], plugins: [{ identifier: 'demo@market', scope: 'user', installationCheck: { passed: true }, configuration: { status: 'unconfigured', reason: 'missingEnabledField', path: '' }, passed: false }] })).toEqual([])
  expect(() => addMissingUserPlugins({ path: '.claude/settings.json', hash: 'old', bytes: bytes({ enabledPlugins: { 'demo@market': true } }) }, ['demo@market'])).toThrow()
})
