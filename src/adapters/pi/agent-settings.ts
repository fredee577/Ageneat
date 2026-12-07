import { piRules } from '../agent-rules'
import type { AgentSetting, AgentSettingChange } from '../../contracts/agent-settings'
import type { ProjectFile } from '../../contracts/project-write'

export const userSettingsPath = piRules.userSettingsPath
export function readAgentSettings(file: ProjectFile): AgentSetting[] {
  if (file.path !== userSettingsPath || file.bytes == null && file.hash != null) throw Error('Invalid settings file')
  const config = file.bytes == null ? {} : JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes)))
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Invalid settings object')
  if (config.defaultProjectTrust !== undefined && !['ask', 'always', 'never'].includes(config.defaultProjectTrust)) throw Error('Invalid project trust setting')
  return [{ id: 'defaultProjectTrust', labelKey: 'agentSettings.defaultProjectTrust', hintKey: 'agentSettings.defaultProjectTrustHint', control: 'toggle', value: config.defaultProjectTrust === 'always' }]
}
export function changeAgentSetting(file: ProjectFile, id: string, value: boolean | string): AgentSettingChange[] {
  readAgentSettings(file)
  if (id !== 'defaultProjectTrust' || typeof value !== 'boolean') throw Error('Invalid setting change')
  // 关闭恢复默认询问，不改目录信任记录。 / Off restores prompting without changing saved directory decisions.
  return [{ path: ['defaultProjectTrust'], value: value ? 'always' : 'ask' }]
}
