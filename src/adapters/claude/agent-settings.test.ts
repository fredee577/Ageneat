import { expect, it } from 'vitest'
import { readAgentSettings, changeAgentSetting, userSettingsPath } from './agent-settings'
import type { ProjectFile } from '../../contracts/project-write'

const file = (value?: unknown): ProjectFile => ({ path: userSettingsPath, hash: value === undefined ? null : 'current', bytes: value === undefined ? null : [...new TextEncoder().encode(JSON.stringify(value))] })

it('缺失配置沿用默认值；权限开关同时设置默认模式和启用提示', () => {
  const source = file()
  expect(readAgentSettings(source).map(setting => setting.value)).toEqual([false, 'stable'])
  expect(changeAgentSetting(source, 'autoDangerousMode', true)).toEqual([
    { path: ['permissions', 'defaultMode'], value: 'bypassPermissions' },
    { path: ['skipDangerousModePermissionPrompt'], value: true },
  ])
  expect(changeAgentSetting(file({ permissions: { defaultMode: 'bypassPermissions' } }), 'autoDangerousMode', false)).toEqual([
    { path: ['permissions', 'defaultMode'], value: 'default' },
    { path: ['skipDangerousModePermissionPrompt'], value: false },
  ])
})
it('不再提供自动更新，修改渠道保留原有环境设置', () => {
  const source = file({ env: { DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })
  const before = structuredClone(source)
  expect(readAgentSettings(source).map(setting => setting.id)).toEqual(['autoDangerousMode', 'updateChannel'])
  expect(() => changeAgentSetting(source, 'autoUpdate', true)).toThrow()
  expect(changeAgentSetting(source, 'updateChannel', 'stable')).toEqual([{ path: ['autoUpdatesChannel'], value: 'stable' }])
  expect(source).toEqual(before)
})
it('拒绝错误格式、未知设置、无效值及已禁用的权限模式', () => {
  for (const value of [[], null, { permissions: [] }, { permissions: { defaultMode: true } }, { autoUpdatesChannel: 'preview' }]) expect(() => readAgentSettings(file(value))).toThrow()
  expect(() => changeAgentSetting(file(), 'unknown', true)).toThrow()
  expect(() => changeAgentSetting(file(), 'autoUpdate', 'true')).toThrow()
  expect(() => changeAgentSetting(file(), 'updateChannel', 'preview')).toThrow()
  expect(() => changeAgentSetting(file({ permissions: { disableBypassPermissionsMode: 'disable' } }), 'autoDangerousMode', true)).toThrow()
})

it('已配置的更新渠道优先于默认 stable', () => {
  expect(readAgentSettings(file({ autoUpdatesChannel: 'latest' })).find(item => item.id === 'updateChannel')?.value).toBe('latest')
})
