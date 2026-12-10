import { expect, it, vi } from 'vitest'
import { createPreferenceServices } from './preferences'
import { defaultPreferences } from '../contracts/preferences'
it('保存失败保持错误，不用默认值覆盖已有偏好', async () => {
  const save = vi.fn(async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } }))
  const service = createPreferenceServices({ readPreferences: async () => { throw Error('unavailable') }, savePreferences: save })
  expect(await service.load()).toMatchObject({ ok: false })
  expect(await service.save(defaultPreferences)).toMatchObject({ ok: false })
  expect(save).toHaveBeenCalledWith(defaultPreferences)
})

it('默认开启自动发现并使用软链接写入 Skill', () => {
  expect(defaultPreferences.autoImportProjectResources).toBe(true)
  expect(defaultPreferences.skillWriteMode).toBe('symlink')
})

it('自动管理默认关闭且与自动入库独立', () => {
  expect(defaultPreferences.autoManageProjectResources).toBe(false)
  expect(defaultPreferences.autoRelinkSkills).toBe(false)
  expect(defaultPreferences.showModifiedStatusInOverview).toBe(true)
  expect(defaultPreferences.autoImportProjectResources).toBe(true)
})

it('Markdown 默认使用渲染预览', () => { expect(defaultPreferences.markdownPreviewMode).toBe('rendered') })

it('CLI 命令检查默认关闭，版本检查仍每天执行', () => {
  expect(defaultPreferences.cliCommandCheck).toBe(false)
  expect(defaultPreferences.cliVersionFrequency).toBe('daily')
})
