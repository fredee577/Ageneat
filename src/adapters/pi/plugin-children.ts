import { minimatch } from 'minimatch'
import ignore from 'ignore'
import type { PluginChildrenAdapter, PluginChild, PluginInventory } from '../../contracts/plugin-children'
import { canonicalSource, document, encode, filterFields, object, packageSource, packages, setPackageEnabled, compactPackage, toggleProjectPlugin } from './project-plugin'
import { packagePath } from './paths'
import { piRules } from '../agent-rules'

function normalize(path: string): string {
  const parts: string[] = []
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return `${path.startsWith('/') ? '/' : ''}${parts.join('/')}`
}
function entryFor(file: Parameters<PluginChildrenAdapter['read']>[0], identifier: string) {
  const config = document(file)
  const entry = packages(config).find(entry => canonicalSource(packageSource(entry), file.path === piRules.pluginConfigPath) === identifier)
  if (!entry) throw new Error('Missing package')
  return { config, entry, value: typeof entry === 'string' ? { source: entry } : object(entry) }
}
function patterns(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw new Error('Invalid resource filters')
  return value as string[]
}
function matches(path: string, pattern: string, root: string, exact = false): boolean {
  const value = pattern.replace(/^\.\//u, '').replaceAll('\\', '/')
  const candidates = [path, `${root}/${path}`, ...(path.endsWith('/SKILL.md') ? [path.slice(0, -9), `${root}/${path.slice(0, -9)}`] : [])]
  if (exact) return candidates.includes(value)
  return [...candidates, path.split('/').at(-1)!, ...(path.endsWith('/SKILL.md') ? [path.split('/').at(-2)!] : [])].some(candidate => minimatch(candidate, value))
}
function enabled(path: string, filters: string[] | undefined, root: string): boolean {
  if (!filters) return true
  if (!filters.length) return false
  const include = filters.filter(p => !/^[!+-]/u.test(p))
  let result = !include.length || include.some(p => matches(path, p, root))
  if (filters.some(p => p.startsWith('!') && matches(path, p.slice(1), root))) result = false
  if (filters.some(p => p.startsWith('+') && matches(path, p.slice(1), root, true))) result = true
  if (filters.some(p => p.startsWith('-') && matches(path, p.slice(1), root, true))) result = false
  return result
}
function inventoryFiles(inventory: PluginInventory) {
  const files = new Set<string>(), dirs = new Set<string>([''])
  const walk = (nodes: PluginInventory['nodes'], prefix = '') => nodes.forEach(node => {
    const path = prefix + node.name
    if (node.kind === 'file') files.add(path)
    if (node.kind === 'directory') { dirs.add(path); walk(node.children, path + '/') }
  })
  walk(inventory.nodes)
  return { files, dirs }
}
function manifest(inventory: PluginInventory, path: string): Record<string, unknown> {
  const text = inventory.manifests[path]
  if (!text) return {}
  const value = object(JSON.parse(text))
  return value.pi === undefined ? {} : object(value.pi)
}

export const pluginChildren: PluginChildrenAdapter = {
  source(identifier, home, projectPath) {
    identifier = identifier.replace(/^extension:/u, '')
    if (identifier.startsWith('~/')) return normalize(`${home}/${identifier.slice(2)}`)
    if (/^(?:\/|[A-Za-z]:[\\/])/u.test(identifier)) return normalize(identifier)
    if (/^(?:npm:|git:|https?:|git@)/u.test(identifier)) {
      const path = packagePath(identifier)
      if (!path) throw new Error('Unsupported package source')
      return normalize(projectPath ? `${projectPath}/.pi/${path.slice('.pi/agent/'.length)}` : `${home}/${path}`)
    }
    return normalize(`${projectPath ? `${projectPath}/.pi` : `${home}/.pi/agent`}/${identifier}`)
  },
  read(file, plugin, inventory) {
    const { value, entry } = entryFor(file, plugin.identifier)
    // 关闭时展示保存的选择，实际加载状态仍为关闭。 / Saved selection is visual only while the package remains disabled.
    const closed = filterFields.every(field => Array.isArray(value[field]) && (value[field] as unknown[]).length === 0)
    const saved = closed && value.usercustomsrestore !== undefined ? object(value.usercustomsrestore) : {}
    const { files, dirs } = inventoryFiles(inventory)
    const pi = manifest(inventory, 'package.json')
    let incomplete = inventory.incomplete
    const allowed = (path: string, base: string) => {
      const relative = path.slice(base ? base.length + 1 : 0)
      if (relative.split('/').some(p => p.startsWith('.') || p === 'node_modules')) return false
      const ig = ignore()
      const parents = relative.split('/').slice(0, -1)
      for (let depth = 0; depth <= parents.length; depth++) {
        const prefix = parents.slice(0, depth).join('/')
        for (const name of ['.gitignore', '.ignore', '.fdignore']) {
          const text = inventory.manifests[[base, prefix, name].filter(Boolean).join('/')]
          if (text) ig.add(text.split(/\r?\n/u).filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
            const negative = line.startsWith('!')
            const pattern = (negative ? line.slice(1) : line).replace(/^\//u, '')
            return `${negative ? '!' : ''}${prefix ? prefix + '/' : ''}${pattern}`
          }))
        }
      }
      return !ig.ignores(relative)
    }
    const collect = (path: string, field: string): string[] => {
      path = path.replace(/^\.\//u, '').replace(/\/$/u, '')
      if (path.startsWith('/') || path.split('/').includes('..')) { incomplete = true; return [] }
      if (files.has(path)) return [path]
      if (!dirs.has(path)) return []
      const prefix = path ? path + '/' : ''
      if (field === 'extensions') {
        const explicit = patterns(manifest(inventory, `${prefix}package.json`).extensions)
        if (explicit?.length) return explicit.map(p => prefix + p).filter(p => files.has(p))
        for (const name of ['index.ts', 'index.js']) if (files.has(prefix + name)) return [prefix + name]
        const direct = [...files].filter(p => p.startsWith(prefix) && !p.slice(prefix.length).includes('/') && /\.(ts|js)$/u.test(p) && allowed(p, path))
        const subdirs = [...dirs].filter(p => p.startsWith(prefix) && p !== path && !p.slice(prefix.length).includes('/') && allowed(p, path))
        return [...direct, ...subdirs.flatMap(p => {
          const declared = patterns(manifest(inventory, p + '/package.json').extensions)
          if (declared?.length) return declared.map(item => p + '/' + item).filter(item => files.has(item))
          const index = ['index.ts', 'index.js'].map(name => p + '/' + name).find(item => files.has(item))
          return index ? [index] : []
        })]
      }
      if (field === 'skills') {
        if (files.has(prefix + 'SKILL.md')) return [prefix + 'SKILL.md']
        return [...files].filter(p => p.startsWith(prefix) && allowed(p, path) && (p.endsWith('/SKILL.md') || (!p.slice(prefix.length).includes('/') && p.endsWith('.md'))))
          .filter(p => ![...files].some(parent => parent !== p && parent.endsWith('/SKILL.md') && p.startsWith(parent.slice(0, -8))))
      }
      return [...files].filter(p => p.startsWith(prefix) && allowed(p, path) && (field === 'skills' ? p.endsWith('/SKILL.md') || p === 'SKILL.md' : field === 'prompts' ? p.endsWith('.md') : p.endsWith('.json')))
    }
    const children: PluginChild[] = []
    for (const field of filterFields) {
      const declared = patterns(pi[field])
      const sources = declared?.length ? declared.filter(p => !/^[!+-]/u.test(p)) : [field]
      const candidates = [...new Set(sources.flatMap(source => /[*?\[\]{}]/u.test(source)
        ? [...files, ...dirs].filter(p => minimatch(p, source)).flatMap(p => collect(p, field)) : collect(source, field)))]
      const overrides = declared?.filter(p => /^[!+-]/u.test(p)) ?? []
      const filters = patterns(value[field])
      for (const path of candidates.filter(p => !overrides.length || enabled(p, overrides, inventory.path)).sort()) {
        if (/[\x00-\x1f*?\[\]{}!]/u.test(path) || path.split('/').includes('..')) { incomplete = true; continue }
        const defaultOff = filters === undefined && (declared?.length === 0 || typeof entry === 'string' && filterFields.some(k => pi[k] !== undefined) && pi[field] === undefined)
        children.push({ field, path, name: field === 'skills' && path.endsWith('/SKILL.md') ? path.slice(0, -9).split('/').at(-1)! : path, enabled: !defaultOff && enabled(path, filters, inventory.path),
          ...(closed ? { selected: !(patterns(saved[field]) === undefined && (declared?.length === 0 || filterFields.some(k => pi[k] !== undefined) && pi[field] === undefined)) && enabled(path, patterns(saved[field]), inventory.path) } : {}),
        })
      }
    }
    const active = children.some(child => child.enabled)
    return { children, incomplete, enabled: incomplete ? plugin.enabled === true : active, editable: !incomplete && active }
  },
  change(file, plugin, children, child, state) {
    const { config, entry, value } = entryFor(file, plugin.identifier)
    if (!children.some(item => item.field === child.field && item.path === child.path)) throw new Error('Unknown package resource')
    // 保存当前禁用集合；子项操作替换旧方案，不生成恢复记录。 / Child edits replace filters with exclusions and never create restore records.
    const selected = children.map(item => item.field === child.field && item.path === child.path ? { ...item, enabled: state } : item)
    const filters = Object.fromEntries(filterFields.map(field => [field, selected.filter(item => item.field === field && !item.enabled).map(item => '-' + item.path)]))
    const copy = { ...value }
    delete copy.usercustomsrestore
    for (const field of filterFields) {
      if (filters[field].length) copy[field] = filters[field]
      else delete copy[field]
    }
    config.packages = packages(config).map(item => item === entry ? compactPackage(copy) : item)
    return { file: { ...file, bytes: encode(config) }, filters }
  },
  master(file, plugin, inventory, state) {
    const changed = toggleProjectPlugin(file, plugin.identifier, state)
    if (!state || this.read(changed, plugin, inventory).enabled) return { file: changed }
    // 恢复后仍全部关闭时回到默认加载。 / An all-disabled restore falls back to package defaults.
    const { config, entry, value } = entryFor(changed, plugin.identifier)
    const copy = { ...value }
    for (const field of filterFields) delete copy[field]
    delete copy.usercustomsrestore
    config.packages = packages(config).map(item => item === entry ? compactPackage(copy) : item)
    return { file: { ...file, bytes: encode(config) }, filters: Object.fromEntries(filterFields.map(field => [field, []])) }
  },
}
