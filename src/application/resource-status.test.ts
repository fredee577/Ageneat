import { expect, it } from 'vitest'
import { afterImportStatus, editStatus, overviewStatus, skillImportStatus } from './resource-status'

it('导入进度覆盖差异，结束后恢复，纳管状态不变', () => {
  const row = { modified: true, discovery: { managed: false, status: 'inLibrary' as const } }
  for (const status of ['failed', 'importing', 'added'] as const) expect(overviewStatus(row, status)).toBe(status)
  expect(overviewStatus(row)).toBe('modified')
  expect(afterImportStatus(row)).toBe('modified')
  expect(afterImportStatus({ discovery: { managed: false, status: 'notInLibrary' } })).toBe('inLibrary')
  expect(overviewStatus({ ...row, modified: false })).toBe('inLibrary')
  expect(overviewStatus({ ...row, access: 'readOnly' })).toBe('readOnly')
  expect(overviewStatus({ discovery: { managed: true, status: 'inLibrary' } })).toBeUndefined()
})

it('编辑区和扫描区区分已有配置、已入库和待替换', () => {
  expect(editStatus(false, false, 'existing')).toBe('existing')
  expect(editStatus(true, true)).toBe('modified')
  expect(editStatus(false)).toBe('new')
  expect(skillImportStatus('alreadyInLibrary')).toBe('inLibrary')
  expect(skillImportStatus('ready', true)).toBe('replace')
  expect(skillImportStatus('failed', true)).toBe('failed')
})
