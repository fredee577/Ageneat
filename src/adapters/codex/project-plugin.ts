import { parse } from 'smol-toml'
import type { ProjectFile } from '../../contracts/project-write'
import type { ProjectPlugin } from '../../contracts/project-plugin'
import { setPluginEnabled } from './project-plan'
const path = '.codex/config.toml'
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
