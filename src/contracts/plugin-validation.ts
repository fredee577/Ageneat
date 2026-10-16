import type { NativeScanResult } from './native-scan'

export type PluginValidationReason = 'missingEntry' | 'missingEnabledField' | 'invalidEnabledValue' | 'invalidConfiguration' | 'readFailed' | 'notInspected' | 'rootUnavailable' | 'missingInstallationRecord' | 'invalidInstallationRegistry' | 'ambiguousInstallation' | 'invalidIdentifier' | 'invalidInstallPath' | 'missingFiles' | 'invalidManifest' | 'identityMismatch' | 'installationUnconfirmed'

// 仅用户级只读验证；文件快照由受限读取提供，不携带哈希。 / Read-only user-scope validation from guarded snapshots, without hashes.
export interface PluginValidationInput {
  scope: 'user'
  configRoot: string
  identifiers?: readonly string[]
  inspectedPaths: readonly string[]
  scan: NativeScanResult
}
export interface PluginValidationItem {
  identifier: string
  scope: 'user'
  installationCheck: { passed: boolean; reason?: PluginValidationReason; path?: string }
  configuration: { status: 'enabled' | 'disabled' | 'unconfigured' | 'readFailed'; reason?: PluginValidationReason; path: string }
  passed: boolean
}
export interface PluginValidationResult {
  incomplete: boolean
  issues: { reason: PluginValidationReason; path?: string }[]
  plugins: PluginValidationItem[]
}
