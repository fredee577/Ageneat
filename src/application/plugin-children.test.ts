import { expect, it, vi } from 'vitest'
import { createPluginChildrenServices } from './plugin-children'
import { PiAdapter } from '../adapters/pi/adapter'
import { encode, projectPlugins } from '../adapters/pi/project-plugin'
import type { NativeGateway } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
const adapter = new PiAdapter()
const adapters = { get: () => adapter } as unknown as AdapterRegistry
function setup(project = false, registry: AdapterRegistry = adapters) {
  const file = { path: project ? '.pi/settings.json' : '.pi/agent/settings.json', hash: 'fresh', bytes: encode({ packages: ['npm:demo'] }) }
  const child = { field: 'extensions', path: 'extensions/a.ts', name: 'extensions/a.ts', enabled: true }
  const inventory = { path: '/home/.pi/agent/npm/node_modules/demo', incomplete: false, manifests: {}, nodes: [{ name: 'extensions', kind: 'directory', children: [{ name: 'a.ts', kind: 'file', children: [] }] }] }
  const save = async (request: import('../contracts/project-plugin').ProjectPluginWrite) => { file.bytes = request.file.bytes!; file.hash = 'saved'; return { ok: true, value: undefined } }
  const writeUserPlugin = vi.fn(save)
  const writeProjectPlugin = vi.fn(save)
  const readPluginInventory = vi.fn(async () => ({ ok: true, value: inventory }))
  const gateway = { readUserPluginConfiguration: async () => ({ ok: true, value: { home: '/home', file } }), inspectConfiguration: async () => ({ ok: true, value: [file] }), readPluginInventory, writeUserPlugin, writeProjectPlugin } as unknown as NativeGateway
  return { file, child, inventory, writeUserPlugin, writeProjectPlugin, readPluginInventory, services: createPluginChildrenServices(registry, gateway), plugin: projectPlugins([file])[0], scope: { agentId: 'pi' as const, ...(project ? { projectPath: '/home/project' } : {}) } }
}
it.each([false, true])('loads lazily and writes child filters in project=%s', async project => {
  const f = setup(project)
  expect(f.readPluginInventory).not.toHaveBeenCalled()
  expect((await f.services.load(f.scope, f.plugin)).ok).toBe(true)
  expect((await f.services.toggle(f.scope, f.plugin, f.child, false)).ok).toBe(true)
  expect(f.readPluginInventory).toHaveBeenCalledTimes(3)
  const write = project ? f.writeProjectPlugin : f.writeUserPlugin
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ expectedHash: 'fresh', filters: { extensions: ['-extensions/a.ts'], skills: [], prompts: [], themes: [] } }))
  expect(project ? f.writeUserPlugin : f.writeProjectPlugin).not.toHaveBeenCalled()
})
it('rejects stale configuration, unknown resources and incomplete inventory', async () => {
  const f = setup()
  expect((await f.services.toggle(f.scope, { ...f.plugin, hash: 'stale' }, f.child, false)).ok).toBe(false)
  expect(f.readPluginInventory).not.toHaveBeenCalled()
  expect((await f.services.toggle(f.scope, f.plugin, { ...f.child, path: 'missing.ts' }, false)).ok).toBe(false)
  f.inventory.incomplete = true
  expect((await f.services.toggle(f.scope, f.plugin, f.child, false)).ok).toBe(false)
  expect(f.writeUserPlugin).not.toHaveBeenCalled()
})

it.each([false, true])('整包开关和子项共用作用域写入保护 project=%s', async project => {
  const f = setup(project)
  const pending = f.services.setEnabled(f.scope, f.plugin, false)
  expect((await f.services.toggle(f.scope, f.plugin, f.child, false)).ok).toBe(false)
  expect((await pending).ok).toBe(true)
  const write = project ? f.writeProjectPlugin : f.writeUserPlugin
  expect(write).toHaveBeenCalledTimes(1)
  expect(write).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, expectedHash: 'fresh' }))
})

it.each([false, true])('关闭整包后拒绝子项直接开启 project=%s', async project => {
  const f = setup(project)
  f.file.bytes = encode({ packages: [{ source: 'npm:demo', extensions: [], skills: [], prompts: [], themes: [] }] })
  expect((await f.services.toggle(f.scope, f.plugin, f.child, true)).ok).toBe(false)
  expect(f.writeUserPlugin).not.toHaveBeenCalled()
  expect(f.writeProjectPlugin).not.toHaveBeenCalled()
})

it('写入接口成功但回读内容不一致时不报告成功', async () => {
  const f = setup()
  f.writeUserPlugin.mockImplementationOnce(async () => ({ ok: true, value: undefined }))
  expect((await f.services.setEnabled(f.scope, f.plugin, false)).ok).toBe(false)
})

it.each([false, true])('只读子资源可展开但不得写入 project=%s', async project => {
  const f = setup(project, { ...adapters, resourceCapability: () => ({ children: { toggle: false } }) })
  expect((await f.services.load(f.scope, f.plugin)).ok).toBe(true)
  expect(await f.services.toggle(f.scope, f.plugin, f.child, false)).toMatchObject({ ok: false, error: { code: 'unsupported' } })
  expect(f.writeUserPlugin).not.toHaveBeenCalled()
  expect(f.writeProjectPlugin).not.toHaveBeenCalled()
})
it('未声明 children 时不读取插件目录', async () => {
  const f = setup(false, { ...adapters, resourceCapability: () => ({}) })
  expect((await f.services.load(f.scope, f.plugin)).ok).toBe(false)
  expect(f.readPluginInventory).not.toHaveBeenCalled()
})
