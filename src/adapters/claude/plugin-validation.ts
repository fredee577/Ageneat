import { claudeRules } from '../agent-rules'
import type { PluginValidationInput, PluginValidationItem, PluginValidationResult } from '../../contracts/plugin-validation'
import { atOrBelow, normalizePluginPath, record, validPluginIdentifier, validationContext, validationItem } from '../plugin-validation'

export function validatePluginAvailability(input: PluginValidationInput): PluginValidationResult {
  const root = normalizePluginPath(input.configRoot)
  const context = validationContext(input)
  const settingsPath = `${root}/${claudeRules.pluginConfigPath.slice(claudeRules.scanRoot.length + 1)}`
  const registryPath = `${root}/${claudeRules.pluginRegistryPath.slice(claudeRules.scanRoot.length + 1)}`
  const settings = context.document(settingsPath, JSON.parse, 'invalidConfiguration')
  const registry = context.document(registryPath, JSON.parse, 'invalidInstallationRegistry')
  const enabled = record(settings.value?.enabledPlugins)
  const installations = record(registry.value?.plugins)
  const settingsFailure = settings.reason ?? (settings.value?.enabledPlugins !== undefined && !enabled ? 'invalidConfiguration' : undefined)
  const registryFailure = registry.reason ?? (registry.value?.plugins !== undefined && !installations ? 'invalidInstallationRegistry' : undefined)
  if (settingsFailure) context.addIssue(settingsFailure, settingsPath)
  if (registryFailure) context.addIssue(registryFailure, registryPath)
  const identifiers = new Set(input.identifiers ?? [...Object.keys(enabled ?? {}), ...Object.entries(installations ?? {}).filter(([, entries]) => !Array.isArray(entries) || entries.some(entry => record(entry)?.scope === 'user')).map(([id]) => id)])
  const check = (identifier: string): PluginValidationItem['installationCheck'] => {
    if (!validPluginIdentifier(identifier)) return { passed: false, reason: 'invalidIdentifier' }
    if (registryFailure) return { passed: false, reason: registryFailure }
    const entries = installations?.[identifier]
    if (entries !== undefined && !Array.isArray(entries)) { context.addIssue('invalidInstallationRegistry', registryPath); return { passed: false, reason: 'invalidInstallationRegistry' } }
    const selected = (Array.isArray(entries) ? entries : []).map(record).filter(entry => entry?.scope === 'user')
    if (!selected.length) return { passed: false, reason: 'missingInstallationRecord' }
    if (selected.length !== 1) return { passed: false, reason: 'ambiguousInstallation' }
    const rawPath = selected[0]?.installPath
    if (typeof rawPath !== 'string') return { passed: false, reason: 'invalidInstallPath' }
    const path = normalizePluginPath(rawPath)
    if (!atOrBelow(path, `${root}/${claudeRules.pluginRoots[0].slice(claudeRules.scanRoot.length + 1)}`) || path.split('/').some(part => part === '..' || part === '.')) return { passed: false, reason: 'invalidInstallPath' }
    const unreadable = context.unavailable(path, false)
    if (unreadable) return { passed: false, reason: unreadable, path }
    const files = input.scan.files.filter(file => atOrBelow(normalizePluginPath(file.sourcePath), path))
    if (!files.length) return { passed: false, reason: 'missingFiles', path }
    const manifestPath = `${path}/${claudeRules.pluginManifestPaths[0]}`
    const manifestFile = files.find(file => normalizePluginPath(file.sourcePath) === manifestPath)
    if (manifestFile) {
      const manifest = context.document(manifestPath, JSON.parse, 'invalidManifest')
      if (manifest.reason) return { passed: false, reason: manifest.reason, path }
      if (manifest.value?.name !== identifier.split('@')[0]) return { passed: false, reason: 'identityMismatch', path }
    }
    // 安装登记与实体存在足够，不诊断内部组件。 / Registry and package presence suffice; do not diagnose components.
    return { passed: true, path }
  }
  return context.finish([...identifiers].sort().map(id => validationItem(id, check(id), context.configuration(settingsPath, enabled, id, false, settingsFailure))))
}
