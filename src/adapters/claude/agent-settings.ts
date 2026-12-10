import { claudeRules } from '../agent-rules'
import type { AgentSetting, AgentSettingChange } from '../../contracts/agent-settings'
import type { ProjectFile } from '../../contracts/project-write'

export const userSettingsPath = claudeRules.userSettingsPath
function document(file: ProjectFile): Record<string, unknown> {
  if (file.path !== userSettingsPath || file.bytes == null && file.hash != null) throw Error('Invalid settings file')
  const value: unknown = file.bytes == null ? {} : JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes)))
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid settings object')
  return value as Record<string, unknown>
}
function object(value: unknown): Record<string, unknown> {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid settings section')
  return value as Record<string, unknown>
}

export function readAgentSettings(file: ProjectFile): AgentSetting[] {
  const config = document(file), permissions = object(config.permissions)
  if (permissions.defaultMode !== undefined && typeof permissions.defaultMode !== 'string' || config.skipDangerousModePermissionPrompt !== undefined && typeof config.skipDangerousModePermissionPrompt !== 'boolean') throw Error('Invalid permission setting')
  if (config.autoUpdatesChannel !== undefined && !['stable', 'latest'].includes(String(config.autoUpdatesChannel))) throw Error('Invalid update channel')
  return [
    { id: 'autoDangerousMode', labelKey: 'agentSettings.autoDangerousMode', hintKey: permissions.disableBypassPermissionsMode === 'disable' ? 'agentSettings.bypassBlocked' : 'agentSettings.autoDangerousModeHint', control: 'toggle', value: permissions.defaultMode === 'bypassPermissions', disabled: permissions.disableBypassPermissionsMode === 'disable' },
    { id: 'updateChannel', labelKey: 'agentSettings.updateChannel', hintKey: 'agentSettings.updateChannelHint', control: 'select', value: config.autoUpdatesChannel as string ?? 'stable', options: [{ value: 'stable', label: 'stable' }, { value: 'latest', label: 'latest' }] },
  ]
}

export function changeAgentSetting(file: ProjectFile, id: string, value: boolean | string): AgentSettingChange[] {
  const setting = readAgentSettings(file).find(item => item.id === id)
  if (!setting || setting.disabled || typeof setting.value !== typeof value) throw Error('Invalid setting change')
  if (id === 'autoDangerousMode') {
    // 默认权限与启用提示一起设置，仅作用于之后启动的会话。 / Update the default mode and startup prompt for future sessions.
    return [{ path: ['permissions', 'defaultMode'], value: value ? 'bypassPermissions' : 'default' }, { path: ['skipDangerousModePermissionPrompt'], value: Boolean(value) }]
  }
  if (id === 'updateChannel' && (value === 'stable' || value === 'latest')) return [{ path: ['autoUpdatesChannel'], value }]
  throw Error('Invalid setting value')
}
