import { codexRules } from '../agent-rules'
import { parse, stringify } from 'smol-toml'
import type { ProjectFile } from '../../contracts/project-write'
import type { ProjectPlugin } from '../../contracts/project-plugin'
import { sameContent } from '../configuration-conflicts'
import { setPluginEnabled, removeTable } from './project-plan'
const path = codexRules.pluginConfigPath
export function projectPlugins(files: ProjectFile[]): ProjectPlugin[] {
  const file = files.find(file => file.path === path)
  if (!file?.hash) return []
  if (!file.bytes) throw Error('Missing plugin configuration content')
  const plugins = parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes))).plugins
  if (plugins === undefined) return []
  if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) throw Error('Invalid plugins')
  return Object.entries(plugins).map(([identifier, value]) => ({ identifier, name: identifier.split('@')[0], enabled: value && typeof value === 'object' && 'enabled' in value && typeof value.enabled === 'boolean' ? value.enabled : null, filePath: path, hash: file.hash! }))
}
export function toggleProjectPlugin(file: ProjectFile, identifier: string, enabled: boolean): ProjectFile {
  if (!projectPlugins([file]).some(plugin => plugin.identifier === identifier && plugin.enabled !== null)) throw Error('Invalid plugin')
  return { ...file, bytes: [...new TextEncoder().encode(setPluginEnabled(new TextDecoder().decode(new Uint8Array(file.bytes!)), identifier, enabled))] }
}

export function managedProjectPluginIdentifiers(lock: import('../../contracts/project-write').ProjectLock | null): string[] {
  return lock?.outputs.find(output => output.path === path)?.pluginKeys ?? []
}

export function removeProjectPlugins(file: ProjectFile, identifiers: string[]): ProjectFile {
  const content = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? []))
  const data = parse(content)
  const plugins = data.plugins as Record<string, unknown>
  for (const identifier of identifiers) {
    if (!plugins || !Object.hasOwn(plugins, identifier)) throw Error('Plugin missing')
    delete plugins[identifier]
  }
  const patched = identifiers.reduce((text, identifier) => removeTable(text, 'plugins', identifier), content)
  let result = stringify(data)
  try { if (sameContent(parse(patched), data)) result = patched } catch { /* 非标准布局回退序列化。 / Serialize nonstandard layouts. */ }
  return { ...file, bytes: [...new TextEncoder().encode(result)] }
}
