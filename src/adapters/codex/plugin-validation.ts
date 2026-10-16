import { parse } from 'smol-toml'
import type { PluginValidationInput, PluginValidationItem, PluginValidationReason, PluginValidationResult } from '../../contracts/plugin-validation'
import { atOrBelow, normalizePluginPath, record, validPluginIdentifier, validationContext, validationItem } from '../plugin-validation'

export function validatePluginAvailability(input: PluginValidationInput): PluginValidationResult {
  const root = normalizePluginPath(input.configRoot)
  const path = `${root}/config.toml`
  const context = validationContext(input)
  const settings = context.document(path, parse, 'invalidConfiguration')
  const entries = record(settings.value?.plugins)
  const failure = settings.reason ?? (settings.value?.plugins !== undefined && !entries ? 'invalidConfiguration' : undefined)
  if (failure) context.addIssue(failure, path)
  const check = (identifier: string): PluginValidationItem['installationCheck'] => {
    if (!validPluginIdentifier(identifier)) return { passed: false, reason: 'invalidIdentifier' }
    const [name, marketplace] = identifier.split('@')
    const base = `${root}/plugins/cache/${marketplace}/${name}`
    const unreadable = context.unavailable(base, false)
    if (unreadable) return { passed: false, reason: unreadable, path: base }
    const failedRoots = [...input.scan.skippedPaths, ...(input.scan.danglingLinks ?? []).map(link => link.sourcePath)]
      .filter(value => atOrBelow(normalizePluginPath(value), base) && /^[^/]+$/u.test(normalizePluginPath(value).slice(base.length + 1)))
    if (failedRoots.length) { context.addIssue('readFailed', failedRoots[0]); return { passed: false, reason: 'readFailed', path: base } }
    const candidates = input.scan.files.filter(file => {
      const source = normalizePluginPath(file.sourcePath)
      return atOrBelow(source, base) && /^[^/]+\/(?:\.codex-plugin\/)?plugin\.json$/u.test(source.slice(base.length + 1))
    })
    // latest 等别名按实体目录去重；不同实体版本不猜测优先级。 / Deduplicate aliases by real package root; never guess between distinct versions.
    const packages = new Map<string, typeof candidates>()
    for (const file of candidates) {
      const resolved = normalizePluginPath(file.resolvedPath)
      const suffix = file.sourcePath.endsWith('/.codex-plugin/plugin.json') ? '/.codex-plugin/plugin.json' : '/plugin.json'
      if (!resolved.endsWith(suffix)) return { passed: false, reason: 'invalidInstallPath', path: base }
      const actual = resolved.slice(0, -suffix.length)
      if (!atOrBelow(actual, base) || actual.split('/').includes('..')) return { passed: false, reason: 'invalidInstallPath', path: actual }
      packages.set(actual, [...(packages.get(actual) ?? []), file])
    }
    if (!packages.size) return { passed: false, reason: 'missingFiles', path: base }
    if (packages.size !== 1) return { passed: false, reason: 'ambiguousInstallation', path: base }
    const [actual, manifests] = [...packages][0]
    const fail = (reason: PluginValidationReason): PluginValidationItem['installationCheck'] => ({ passed: false, reason, path: actual })
    for (const file of manifests) {
      const unreadableManifest = context.unavailable(normalizePluginPath(file.sourcePath), false)
      if (unreadableManifest) return fail(unreadableManifest)
      if (file.content === null) { context.addIssue('readFailed', file.sourcePath); return fail('readFailed') }
      let manifest: Record<string, unknown> | undefined
      try { manifest = record(JSON.parse(file.content)) } catch { /* 返回格式错误。 / Report malformed manifests. */ }
      if (!manifest) return fail('invalidManifest')
      if (manifest.name !== name) return fail('identityMismatch')
    }
    // Manifest 仅核对实体身份，不诊断声明的组件。 / Check package identity only, not declared components.
    return { passed: true, path: actual }
  }
  const identifiers = input.identifiers ?? Object.keys(entries ?? {})
  return context.finish([...new Set(identifiers)].sort().map(identifier => validationItem(identifier, check(identifier), context.configuration(path, entries, identifier, true, failure))))
}
