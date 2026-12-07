import type { PluginValidationInput, PluginValidationItem, PluginValidationReason } from '../../contracts/plugin-validation'
import { normalizePluginPath, record, validationContext, validationItem } from '../plugin-validation'
import { encode, projectPlugins, pluginDisplayName } from './project-plugin'
import { packagePath } from './paths'
import { piRules } from '../agent-rules'

export function validatePluginAvailability(input: PluginValidationInput) {
  const root = normalizePluginPath(input.configRoot)
  const path = `${root}/settings.json`
  const context = validationContext(input)
  const settings = context.document(path, JSON.parse, 'invalidConfiguration')
  let plugins: ReturnType<typeof projectPlugins> = []
  let failure: PluginValidationReason | undefined = settings.reason
  try {
    if (!failure) plugins = projectPlugins([{ path: piRules.pluginConfigPath, hash: 'snapshot', bytes: encode(settings.value ?? {}) }], { home: root.slice(0, -'/.pi/agent'.length) })
  } catch { failure = 'invalidConfiguration'; context.addIssue(failure, path) }
  const identifiers = input.identifiers ?? plugins.map(plugin => plugin.identifier)
  return context.finish([...new Set(identifiers)].map(identifier => {
    const plugin = plugins.find(plugin => plugin.identifier === identifier)
    const configuration: PluginValidationItem['configuration'] = failure ? { path, status: 'readFailed', reason: failure }
      : !plugin ? { path, status: 'unconfigured', reason: 'missingEntry' }
      : plugin.enabled === null ? { path, status: 'readFailed', reason: 'invalidEnabledValue' }
      : { path, status: plugin.enabled ? 'enabled' : 'disabled' }
    const source = identifier.replace(/^extension:/u, '')
    const relative = packagePath(source)
    const extension = identifier.startsWith('extension:') || /\.[cm]?[jt]s$/u.test(source)
    const target = relative ? `${root}/${relative.slice(piRules.scanRoot.length + 1)}${extension ? '' : '/package.json'}` : ''
    let check: PluginValidationItem['installationCheck'] = { passed: false, reason: 'invalidInstallPath' }
    if (target) {
      const unavailable = context.unavailable(target)
      const file = input.scan.files.find(file => normalizePluginPath(file.sourcePath) === target)
      if (unavailable) check = { passed: false, reason: unavailable, path: target }
      else if (!file) check = { passed: false, reason: 'missingFiles', path: target }
      else if (file.content === null) check = { passed: false, reason: 'readFailed', path: target }
      else if (extension) check = { passed: true, path: target }
      else {
        try {
          const manifest = record(JSON.parse(file.content))
          const valid = manifest && typeof manifest.name === 'string' && manifest.name.length > 0
          check = { passed: Boolean(valid), ...(valid ? {} : { reason: 'invalidManifest' as const }), path: target }
          if (valid && source.startsWith('npm:') && manifest.name !== pluginDisplayName(source)) check = { passed: false, reason: 'identityMismatch', path: target }
        } catch { check = { passed: false, reason: 'invalidManifest', path: target } }
      }
    }
    return validationItem(identifier, check, configuration)
  }))
}
