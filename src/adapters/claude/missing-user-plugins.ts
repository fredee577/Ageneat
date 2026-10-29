import { claudeRules } from '../agent-rules'
import type { PluginValidationResult } from '../../contracts/plugin-validation'
import type { MissingUserPlugin } from '../../contracts/missing-user-plugins'
import type { ProjectFile } from '../../contracts/project-write'
import { record, validPluginIdentifier } from '../plugin-validation'

export function missingUserPlugins(result: PluginValidationResult): MissingUserPlugin[] {
  return result.plugins.filter(item => item.scope === 'user' && item.installationCheck.passed && item.configuration.status === 'unconfigured' && item.configuration.reason === 'missingEntry')
    .map(item => ({ identifier: item.identifier, name: item.identifier.split('@')[0] }))
}
export function addMissingUserPlugins(file: ProjectFile, identifiers: readonly string[]): ProjectFile {
  if (file.path !== claudeRules.pluginConfigPath || !identifiers.length || identifiers.some(id => !validPluginIdentifier(id))) throw Error('Invalid plugin request')
  const data = file.hash === null && file.bytes === null ? {} : record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? []))))
  if (!data) throw Error('Invalid settings')
  const entries = data.enabledPlugins === undefined ? {} : record(data.enabledPlugins)
  if (!entries) throw Error('Invalid plugin settings')
  // 仅新增明确缺失的条目，已有状态必须保留。 / Only add missing entries; preserve every existing state.
  for (const identifier of identifiers) {
    if (Object.hasOwn(entries, identifier)) throw Error('Plugin entry already exists')
    entries[identifier] = false
  }
  data.enabledPlugins = entries
  return { ...file, bytes: [...new TextEncoder().encode(JSON.stringify(data, null, 2) + '\n')] }
}
