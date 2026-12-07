import type { ProjectFile, ProjectLock } from '../../contracts/project-write'
import type { ProjectPlugin, PluginPathContext } from '../../contracts/project-plugin'
import { piRules } from '../agent-rules'

export const filterFields = ['extensions', 'skills', 'prompts', 'themes'] as const
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw { code: 'preconditionFailed', params: { reason: 'invalidFile' } }
  return value as Record<string, unknown>
}
export function document(file: ProjectFile): Record<string, unknown> {
  return file.bytes ? object(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes)))) : {}
}
export function encode(value: unknown): number[] { return [...new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n')] }
export function packageSource(value: unknown): string { return typeof value === 'string' ? value : typeof object(value).source === 'string' ? object(value).source as string : '' }
export function packages(config: Record<string, unknown>): unknown[] {
  if (config.packages === undefined) return []
  if (!Array.isArray(config.packages)) throw { code: 'preconditionFailed', params: { reason: 'invalidFile' } }
  const sources = config.packages.map(packageSource)
  if (sources.some(source => !source) || new Set(sources).size !== sources.length) throw { code: 'preconditionFailed', params: { reason: 'invalidFile' } }
  return config.packages
}
export function packageControllable(value: unknown): boolean { return !(typeof value !== 'string' && object(value).autoload === false) && !/\.[cm]?[jt]s$/u.test(packageSource(value)) }
export function packageEnabled(value: unknown): boolean {
  if (typeof value === 'string') return true
  const entry = object(value)
  return !filterFields.every(field => Array.isArray(entry[field]) && (entry[field] as unknown[]).length === 0)
}
// 保留字段缺省与空数组的差别；外部修改后的恢复标记不自动覆盖。 / Preserve absent versus empty filters; never overwrite external edits during restore.
export function setPackageEnabled(value: unknown, enabled: boolean): unknown {
  const entry = typeof value === 'string' ? { source: value } : structuredClone(object(value))
  if (!packageControllable(entry)) throw { code: 'unsupported', params: {} }
  for (const field of filterFields) if (Object.hasOwn(entry, field) && (!Array.isArray(entry[field]) || (entry[field] as unknown[]).some(value => typeof value !== 'string'))) throw { code: 'preconditionFailed', params: { reason: 'invalidFile' } }
  if (enabled) {
    if (entry.usercustomsrestore !== undefined) {
      if (packageEnabled(entry)) throw { code: 'preconditionFailed', params: { reason: 'fileChanged' } }
      const saved = object(entry.usercustomsrestore)
      if (Object.entries(saved).some(([key, value]) => !filterFields.includes(key as typeof filterFields[number]) || !Array.isArray(value) || value.some(item => typeof item !== 'string'))) throw { code: 'preconditionFailed', params: { reason: 'invalidFile' } }
      for (const field of filterFields) { if (Object.hasOwn(saved, field)) entry[field] = saved[field]; else delete entry[field] }
      delete entry.usercustomsrestore
    } else if (!packageEnabled(entry)) {
      for (const field of filterFields) delete entry[field]
    }
  } else {
    if (!packageEnabled(entry)) return entry
    if (entry.usercustomsrestore !== undefined) throw { code: 'preconditionFailed', params: { reason: 'fileChanged' } }
    const saved = Object.fromEntries(filterFields.filter(field => Object.hasOwn(entry, field)).map(field => [field, entry[field]]))
    // 只备份显式过滤配置，默认加载无需恢复记录。 / Only explicit filters need a restore record.
    for (const field of filterFields) entry[field] = []
    if (Object.keys(saved).length) entry.usercustomsrestore = saved
  }
  return compactPackage(entry)
}
export function compactPackage(entry: Record<string, unknown>): unknown {
  return Object.keys(entry).length === 1 && typeof entry.source === 'string' ? entry.source : entry
}
// 显示名与加载来源分离，保留原标识参与写入。 / Display names never replace source identities used for writes.
export function pluginDisplayName(source: string): string {
  if (source.startsWith('npm:')) return source.slice(4).replace(/(?!^)@[^/]*$/u, '')
  const normalized = source.replaceAll('\\', '/').replace(/\/+$/u, '')
  const name = normalized.split('/').at(-1) || source
  return /^(?:git:|https?:|git@)/u.test(source) ? name.replace(/@[^/]+$/u, '').replace(/\.git$/u, '') : name
}
export function canonicalSource(source: string, user = true): string {
  if (!user || /^(?:[a-z]+:|[~\/])/iu.test(source) || /^[A-Za-z]:[\\/]/u.test(source)) return source
  return `~/.pi/agent/${source.replace(/^\.\//u, '')}`
}
export function canonicalIdentifier(identifier: string, user = true): string { return identifier.startsWith('extension:') ? `extension:${canonicalSource(identifier.slice(10), user)}` : canonicalSource(identifier, user) }
// 按配置所在作用域解析路径；同名不同文件不能合并。 / Resolve paths in configuration scope, never merge by basename.
export function extensionIdentity(source: string, user: boolean, context: PluginPathContext = {}): string {
  let path = source.replaceAll('\\', '/')
  if (path.startsWith('//?/')) path = path.slice(4)
  if (path.startsWith('builtin:') || /[*?\[\]{}]/u.test(path)) return path
  if (path.startsWith('~/') && context.home) path = `${context.home}/${path.slice(2)}`
  else if (!/^(?:\/|~\/|[A-Za-z]:\/)/u.test(path)) path = `${user ? context.home ? `${context.home}/.pi/agent` : '~/.pi/agent' : context.projectPath ? `${context.projectPath}/.pi` : '.'}/${path}`
  path = path.replaceAll('\\', '/')
  const prefix = path.startsWith('/') ? '/' : ''
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop()
    else parts.push(part)
  }
  return prefix + parts.join('/')
}
export function projectPlugins(files: ProjectFile[], context: PluginPathContext = {}): ProjectPlugin[] {
  return files.filter(file => [piRules.pluginConfigPath, piRules.projectPluginConfigPath].includes(file.path) && file.hash).flatMap(file => {
    const config = document(file)
    const user = file.path === piRules.pluginConfigPath
    const groups = new Map<string, string[]>()
    for (const entry of extensionEntries(config).filter(entry => !extensionSource(entry).startsWith('builtin:'))) {
      const key = extensionIdentity(extensionSource(entry), user, context)
      groups.set(key, [...(groups.get(key) ?? []), entry])
    }
    return [
      ...packages(config).map(entry => ({ resourceType: 'package' as const, identifier: canonicalSource(packageSource(entry), file.path === piRules.pluginConfigPath), name: pluginDisplayName(packageSource(entry)), enabled: !packageControllable(entry) ? null : packageEnabled(entry), filePath: file.path, hash: file.hash! })),
      ...Array.from(groups.values()).map(entries => ({ resourceType: 'extension' as const, identifier: `extension:${canonicalSource(extensionSource(entries[0]), user)}`, name: pluginDisplayName(extensionSource(entries[0])), enabled: /[*?\[\]{}]/u.test(entries[0]) ? null : !entries.some(entry => entry.startsWith('-')), filePath: file.path, hash: file.hash! })),
    ]
  })
}
export function toggleProjectPlugin(file: ProjectFile, identifier: string, enabled: boolean, context: PluginPathContext = {}): ProjectFile {
  const config = document(file)
  setPluginEnabled(config, identifier, enabled, file.path === piRules.pluginConfigPath, context)
  return { ...file, bytes: encode(config) }
}
export function removeProjectPlugins(file: ProjectFile, identifiers: readonly string[]): ProjectFile {
  const config = document(file)
  if (identifiers.some(id => !id.startsWith('extension:'))) config.packages = packages(config).filter(entry => !identifiers.includes(packageSource(entry)))
  if (identifiers.some(id => id.startsWith('extension:'))) config.extensions = extensionEntries(config).filter(entry => !identifiers.includes(`extension:${extensionSource(entry)}`))
  return { ...file, bytes: encode(config) }
}
export function managedProjectPluginIdentifiers(lock: ProjectLock | null): string[] { return lock?.outputs.find(output => output.path === piRules.projectPluginConfigPath)?.ownedKeys ?? [] }

export function extensionEntries(config: Record<string, unknown>): string[] {
  if (config.extensions === undefined) return []
  if (!Array.isArray(config.extensions) || config.extensions.some(value => typeof value !== 'string')) throw { code: 'preconditionFailed', params: { reason: 'invalidFile' } }
  return config.extensions as string[]
}
export function extensionSource(value: string): string { return value.replace(/^[+-]/u, '') }
export function setPluginEnabled(config: Record<string, unknown>, identifier: string, enabled: boolean, user = true, context: PluginPathContext = {}): void {
  if (identifier.startsWith('extension:')) {
    const path = identifier.slice(10)
    if (path.startsWith('builtin:') || !path || /[*?\[\]{}]/u.test(path)) throw { code: 'unsupported', params: {} }
    const entries = extensionEntries(config)
    const identity = extensionIdentity(path, user, context)
    const matches = (entry: string) => extensionIdentity(extensionSource(entry), user, context) === identity
    if (!entries.some(matches)) throw { code: 'preconditionFailed', params: { reason: 'fileChanged' } }
    config.extensions = entries.map(entry => matches(entry) ? `${enabled ? '+' : '-'}${extensionSource(entry)}` : entry)
  } else {
    const entries = packages(config)
    if (!entries.some(entry => canonicalSource(packageSource(entry), user) === identifier)) throw { code: 'preconditionFailed', params: { reason: 'fileChanged' } }
    config.packages = entries.map(entry => canonicalSource(packageSource(entry), user) === identifier ? setPackageEnabled(entry, enabled) : entry)
  }
}
