import { describe, expect, it } from 'vitest'
import { pluginChildren } from './plugin-children'
import { document, encode, projectPlugins, toggleProjectPlugin } from './project-plugin'
import type { PluginInventory, PluginChild } from '../../contracts/plugin-children'
import type { LibraryFileNode } from '../../contracts/library'
const file = (packages: unknown[], user = true) => ({ path: user ? '.pi/agent/settings.json' : '.pi/settings.json', bytes: encode({ packages, theme: 'keep' }), hash: 'current' })
const leaf = (name: string): LibraryFileNode => ({ name, kind: 'file', children: [] })
const inventory: PluginInventory = {
  path: '/home/.pi/agent/npm/node_modules/demo', incomplete: false,
  manifests: { 'package.json': JSON.stringify({ pi: { extensions: ['extensions/*.ts'], skills: ['skills'], prompts: ['prompts'], themes: ['themes'] } }) },
  nodes: [leaf('package.json'), { name: 'extensions', kind: 'directory', children: [leaf('hello.ts'), leaf('info.ts')] },
    { name: 'skills', kind: 'directory', children: [{ name: 'demo', kind: 'directory', children: [leaf('SKILL.md'), leaf('notes.md')] }] },
    { name: 'prompts', kind: 'directory', children: [leaf('write.md')] }, { name: 'themes', kind: 'directory', children: [leaf('dark.json')] }],
}
const read = (source: ReturnType<typeof file>) => pluginChildren.read(source, projectPlugins([source])[0], inventory)
const toggle = (source: ReturnType<typeof file>, child: PluginChild, enabled: boolean) => pluginChildren.change(source, projectPlugins([source])[0], read(source).children, child, enabled).file as ReturnType<typeof file>
describe('Pi package children', () => {
  it('enumerates four resource types and respects native filters', () => {
    const source = file([{ source: 'npm:demo', extensions: ['!**/*.ts', '+extensions/info.ts'], skills: [] }])
    const rows = read(source).children
    expect(rows.map(row => [row.path, row.enabled])).toEqual([
      ['extensions/hello.ts', false], ['extensions/info.ts', true], ['skills/demo/SKILL.md', false], ['prompts/write.md', true], ['themes/dark.json', true],
    ])
  })
  it.each([true, false])('isolates child selection and restores master selection in user=%s', user => {
    let source = file([{ source: 'npm:demo', extensions: [], skills: [], prompts: [], themes: [], usercustomsrestore: { extensions: ['+extensions/hello.ts'] } }, 'npm:other'], user)
    const child = read(source).children[1]
    source = toggle(source, child, true)
    expect(read(source).children.filter(row => row.enabled).map(row => row.path)).toEqual([child.path])
    expect(document(source).theme).toBe('keep')
    expect((document(source).packages as unknown[])[1]).toBe('npm:other')
    expect((document(source).packages as Record<string, unknown>[])[0].usercustomsrestore).toBeUndefined()
    source = toggle(source, child, false)
    expect(read(source).children.every(row => !row.enabled)).toBe(true)
    expect((document(source).packages as Record<string, unknown>[])[0].usercustomsrestore).toBeUndefined()
    source = pluginChildren.master(source, projectPlugins([source])[0], inventory, true).file as typeof source
    expect(read(source).children.every(row => row.enabled)).toBe(true)
  })
  it('does not import nested skill documentation or nested skill roots', () => {
    const source = file(['npm:demo'])
    expect(read(source).children.filter(row => row.field === 'skills').map(row => row.path)).toEqual(['skills/demo/SKILL.md'])
  })
  it('normalizes user and project sources without changing identity', () => {
    expect(pluginChildren.source('npm:@scope/demo@1', '/home')).toBe('/home/.pi/agent/npm/node_modules/@scope/demo')
    expect(pluginChildren.source('npm:demo', '/home', '/home/work')).toBe('/home/work/.pi/npm/node_modules/demo')
    expect(pluginChildren.source('../../.pi/agent/learning/demo', '/home', '/home/work')).toBe('/home/.pi/agent/learning/demo')
  })
  it('marks unsupported symlinks incomplete and keeps exact manifests', () => {
    const source = file(['npm:demo'])
    const data = pluginChildren.read(source, projectPlugins([source])[0], { ...inventory, incomplete: true })
    expect(data.incomplete).toBe(true)
  })
})

it.each([true, false])('子项改用负向规则并保留其余选择 user=%s', user => {
  let source = file([{ source: 'npm:demo', extensions: ['extensions/hello.ts'], custom: 42 }], user)
  source = toggle(source, read(source).children[0], false)
  const entry = (document(source).packages as Record<string, unknown>[])[0]
  expect(entry.extensions).toEqual(['-extensions/hello.ts', '-extensions/info.ts'])
  expect(entry).not.toHaveProperty('skills')
  expect(entry).not.toHaveProperty('usercustomsrestore')
  expect(entry.custom).toBe(42)
  source = toggle(source, read(source).children[0], true)
  expect((document(source).packages as Record<string, unknown>[])[0].extensions).toEqual(['-extensions/info.ts'])
  source = toggle(source, read(source).children[1], true)
  expect((document(source).packages as Record<string, unknown>[])[0]).toEqual({ source: 'npm:demo', custom: 42 })
})

it('整包恢复纯禁用方案时回到默认加载，默认开启使用字符串', () => {
  let source = file([{ source: 'npm:demo', extensions: ['-extensions/hello.ts', '-extensions/info.ts'], skills: [], prompts: [], themes: [] }])
  source = toggleProjectPlugin(source, 'npm:demo', false) as typeof source
  const entry = (document(source).packages as Record<string, unknown>[])[0]
  expect(Object.keys(entry).at(-1)).toBe('usercustomsrestore')
  source = pluginChildren.master(source, projectPlugins([source])[0], inventory, true).file as typeof source
  expect(document(source).packages).toEqual(['npm:demo'])
  expect(read(source).children.every(child => child.enabled)).toBe(true)
})

it('整包恢复有效的部分选择而非全部开启', () => {
  let source = file([{ source: 'npm:demo', extensions: ['-extensions/info.ts'] }])
  source = pluginChildren.master(source, projectPlugins([source])[0], inventory, false).file as typeof source
  source = pluginChildren.master(source, projectPlugins([source])[0], inventory, true).file as typeof source
  expect(document(source).packages).toEqual([{ source: 'npm:demo', extensions: ['-extensions/info.ts'] }])
})

it('关闭后保留自定义勾选显示，但所有子项实际仍关闭', () => {
  const source = file([{
    source: 'npm:demo', extensions: [], skills: [], prompts: [], themes: [],
    usercustomsrestore: { extensions: ['-extensions/info.ts'], skills: [] },
  }])
  const rows = read(source).children
  expect(rows.every(row => !row.enabled)).toBe(true)
  expect(rows.map(row => row.selected)).toEqual([true, false, false, true, true])
})

it('默认包关闭后显示默认选择', () => {
  const source = file([{ source: 'npm:demo', extensions: [], skills: [], prompts: [], themes: [] }])
  expect(read(source).children.every(row => !row.enabled && row.selected)).toBe(true)
})
