import { claudeRules } from '../agent-rules'
import type { ProjectFile } from '../../contracts/project-write'
import type { ProjectPlugin } from '../../contracts/project-plugin'
const path = claudeRules.pluginConfigPath
function document(file: ProjectFile): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? [])))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid settings')
  return value as Record<string, unknown>
}
export function projectPlugins(files: ProjectFile[]): ProjectPlugin[] {
  const file = files.find(file => file.path === path)
  if (!file?.hash) return []
  if (!file.bytes) throw Error('Missing plugin configuration content')
  const plugins = document(file).enabledPlugins
  if (plugins === undefined) return []
  if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins)) throw Error('Invalid plugins')
  return Object.entries(plugins).map(([identifier, enabled]) => ({ identifier, name: identifier.split('@')[0], enabled: typeof enabled === 'boolean' ? enabled : null, filePath: path, hash: file.hash! }))
}
export function toggleProjectPlugin(file: ProjectFile, identifier: string, enabled: boolean): ProjectFile {
  const data = document(file)
  const plugins = data.enabledPlugins as Record<string, unknown>
  if (file.path !== path || !Object.hasOwn(plugins, identifier) || typeof plugins[identifier] !== 'boolean') throw Error('Invalid plugin')
  plugins[identifier] = enabled
  return { ...file, bytes: [...new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n')] }
}

export function managedProjectPluginIdentifiers(lock: import('../../contracts/project-write').ProjectLock | null): string[] {
  return lock?.outputs.find(output => output.path === path)?.ownedKeys ?? []
}

export function removeProjectPlugins(file: ProjectFile, identifiers: string[]): ProjectFile {
  const data = document(file)
  const plugins = data.enabledPlugins as Record<string, unknown>
  for (const identifier of identifiers) {
    if (!plugins || !Object.hasOwn(plugins, identifier)) throw Error('Plugin missing')
    delete plugins[identifier]
  }
  return { ...file, bytes: [...new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n')] }
}
