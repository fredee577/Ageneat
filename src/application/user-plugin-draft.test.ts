import { expect, it } from 'vitest'
import { applyPresetPluginStates, userPluginDraft } from './user-plugin-draft'
import type { UserPluginOverview } from './user-plugin'
const overview: UserPluginOverview = { issues: [], incomplete: false, plugins: ['one@market', 'two@market', 'bad@market'].map(identifier => ({ identifier, name: identifier, enabled: false, filePath: '.codex/config.toml', hash: 'base', validation: { identifier, scope: 'user', passed: identifier !== 'bad@market', installationCheck: { passed: identifier !== 'bad@market', ...(identifier === 'bad@market' ? { reason: 'missingFiles' as const } : {}) }, configuration: { path: '/home/.codex/config.toml', status: 'disabled' } } })) }
it('Preset 仅开启匹配有效项，保留其他编辑状态并返回具体原因', () => {
  const result = applyPresetPluginStates(overview, { 'two@market': true }, ['one@market', 'bad@market', 'missing@market'])
  expect(result.enabled).toEqual({ 'one@market': true, 'two@market': true })
  expect(result.issues).toEqual([{ identifier: 'bad@market', reason: 'missingFiles' }, { identifier: 'missing@market', reason: 'missingEntry' }])
  expect(overview.plugins[0].enabled).toBe(false)
})
it('只提交实际变化，切回原值不产生写入；不允许无效项进入草稿', () => {
  expect(userPluginDraft(overview, { 'one@market': false })).toBeUndefined()
  expect(userPluginDraft(overview, { 'one@market': true, 'bad@market': true })).toEqual({ path: '.codex/config.toml', expectedHash: 'base', changes: [{ identifier: 'one@market', enabled: true }] })
})

it('只读插件不进入草稿，Preset 跳过且不新增错误提示', () => {
  const protectedOverview = { ...overview, plugins: overview.plugins.map(plugin => ({ ...plugin, readOnly: plugin.identifier === 'one@market' })) }
  expect(userPluginDraft(protectedOverview, { 'one@market': true, 'two@market': true })?.changes).toEqual([{ identifier: 'two@market', enabled: true }])
  expect(applyPresetPluginStates(protectedOverview, {}, ['one@market'])).toEqual({ enabled: {}, issues: [] })
})
