import type { PluginValidationInput, PluginValidationItem, PluginValidationReason, PluginValidationResult } from '../contracts/plugin-validation'
import { projectPathKey } from '../domain/project-path'

export const normalizePluginPath = (path: string) => projectPathKey(path).replace(/\/$/u, '')
export const atOrBelow = (path: string, root: string) => path === root || path.startsWith(`${root}/`)
export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
export function validPluginIdentifier(identifier: string): boolean {
  return /^[^@/\\\s]+@[^@/\\\s]+$/u.test(identifier) && !identifier.split('@').some(part => ['.', '..', '__proto__', 'constructor', 'prototype'].includes(part))
}
export function validationContext(input: PluginValidationInput) {
  const issues: PluginValidationResult['issues'] = []
  const addIssue = (reason: PluginValidationReason, path?: string) => {
    if (!issues.some(issue => issue.reason === reason && issue.path === path)) issues.push({ reason, ...(path ? { path } : {}) })
  }
  if (!input.scan.rootAvailable) addIssue('rootUnavailable', input.configRoot)
  for (const path of input.scan.skippedPaths) addIssue('readFailed', path)
  const unavailable = (path: string, descendants = true): PluginValidationReason | undefined => {
    if (!input.scan.rootAvailable) return 'rootUnavailable'
    if (input.scan.skippedPaths.some(skipped => atOrBelow(path, normalizePluginPath(skipped)) || descendants && atOrBelow(normalizePluginPath(skipped), path)) || input.scan.danglingLinks?.some(link => atOrBelow(path, normalizePluginPath(link.sourcePath)) || descendants && atOrBelow(normalizePluginPath(link.sourcePath), path))) {
      addIssue('readFailed', path); return 'readFailed'
    }
    if (!input.inspectedPaths.some(root => atOrBelow(path, normalizePluginPath(root)))) {
      addIssue('notInspected', path); return 'notInspected'
    }
  }
  const document = (path: string, parse: (text: string) => unknown, invalid: PluginValidationReason) => {
    const reason = unavailable(path)
    if (reason) return { reason }
    const files = input.scan.files.filter(file => normalizePluginPath(file.sourcePath) === path)
    if (files.length > 1) { addIssue(invalid, path); return { reason: invalid } }
    const file = files[0]
    if (!file) return { value: {} as Record<string, unknown> }
    if (file.content === null) { addIssue('readFailed', path); return { reason: 'readFailed' as const } }
    try {
      const value = record(parse(file.content))
      if (value) return { value }
    } catch { /* 无效内容独立返回原因。 / Report malformed content explicitly. */ }
    addIssue(invalid, path); return { reason: invalid }
  }
  const configuration = (path: string, entries: Record<string, unknown> | undefined, identifier: string, nested: boolean, failure?: PluginValidationReason): PluginValidationItem['configuration'] => {
    if (failure) return { path, status: 'readFailed', reason: failure }
    if (!entries || !Object.hasOwn(entries, identifier)) return { path, status: 'unconfigured', reason: 'missingEntry' }
    let value = entries[identifier]
    if (nested) {
      const table = record(value)
      if (!table) return { path, status: 'readFailed', reason: 'invalidEnabledValue' }
      if (!Object.hasOwn(table, 'enabled')) return { path, status: 'unconfigured', reason: 'missingEnabledField' }
      value = table.enabled
    }
    // 当前两个原生协议只接受布尔值，不猜测字符串语义。 / Both current native protocols require booleans, never inferred strings.
    return typeof value === 'boolean' ? { path, status: value ? 'enabled' : 'disabled' } : { path, status: 'readFailed', reason: 'invalidEnabledValue' }
  }
  const finish = (plugins: PluginValidationItem[]): PluginValidationResult => ({ incomplete: issues.length > 0, issues, plugins })
  return { issues, addIssue, unavailable, document, configuration, finish }
}
export function validationItem(identifier: string, installationCheck: PluginValidationItem['installationCheck'], configuration: PluginValidationItem['configuration']): PluginValidationItem {
  return { identifier, scope: 'user', installationCheck, configuration, passed: installationCheck.passed && ['enabled', 'disabled'].includes(configuration.status) }
}
