import type { UserPluginOverview } from './user-plugin'
import type { PluginStateDraft } from '../contracts/project-write'
import type { PluginValidationReason } from '../contracts/plugin-validation'

export function userPluginDraft(overview: UserPluginOverview | null, enabled: Readonly<Record<string, boolean>>): PluginStateDraft | undefined {
  const changes = overview?.plugins.filter(plugin => !plugin.readOnly && plugin.validation.passed && enabled[plugin.identifier] !== undefined && enabled[plugin.identifier] !== plugin.enabled)
  if (!changes?.length) return undefined
  return { path: changes[0].filePath, expectedHash: changes[0].hash, changes: changes.map(plugin => ({ identifier: plugin.identifier, enabled: enabled[plugin.identifier] })) }
}
export function applyPresetPluginStates(overview: UserPluginOverview, current: Readonly<Record<string, boolean>>, identifiers: readonly string[]) {
  const enabled = { ...current }
  const issues: { identifier: string; reason: PluginValidationReason }[] = []
  for (const identifier of identifiers) {
    const plugin = overview.plugins.find(plugin => plugin.identifier === identifier)
    if (plugin?.readOnly) continue
    if (plugin?.validation.passed) enabled[identifier] = true
    else issues.push({ identifier, reason: plugin?.validation.configuration.reason ?? plugin?.validation.installationCheck.reason ?? 'missingEntry' })
  }
  return { enabled, issues }
}
