import { expect, it, vi } from 'vitest'
import { createInstructionServices } from './library-instruction'
it('标签保存不带正文，正文保存不带标签；保留冲突错误与基线', async () => {
  const error = { code: 'preconditionFailed' as const, params: {} }
  const save = vi.fn(async () => ({ ok: false as const, error }))
  const services = createInstructionServices({ saveLibraryInstruction: save })
  const base = { resourceId: 'instruction/demo', path: '~/.ageneat/library/instructions/demo.md', expectedChecksum: 'baseline' }
  expect(await services.save({ ...base, tags: [' coding ', '', 'coding'] })).toEqual({ ok: false, error })
  expect(save).toHaveBeenLastCalledWith({ ...base, tags: ['coding'] })
  await services.save({ ...base, body: '' })
  expect(save).toHaveBeenLastCalledWith({ ...base, body: '' })
})
it('读取失败转为统一错误，不触发写入', async () => {
  const save = vi.fn()
  const services = createInstructionServices({ readLibraryInstruction: async () => { throw Error('unavailable') }, saveLibraryInstruction: save })
  expect(await services.read('instruction/demo', 'path')).toEqual({ ok: false, error: { code: 'operationFailed', params: {} } })
  expect(save).not.toHaveBeenCalled()
})


it('删除传递文件基准，失败保留错误供界面反馈', async () => {
  const remove = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const services = createInstructionServices({ deleteLibraryInstruction: remove })
  const request = { resourceId: 'instruction/demo', path: '~/.ageneat/library/instructions/demo.md', expectedChecksum: 'checksum', expectedPresets: [] }
  expect(await services.remove!(request)).toEqual({ ok: true, value: undefined })
  expect(remove).toHaveBeenCalledWith(request)
  const failed = createInstructionServices({ deleteLibraryInstruction: async () => { throw Error('failed') } })
  expect(await failed.remove!(request)).toMatchObject({ ok: false, error: { code: 'operationFailed' } })
})

it('删除预览保留引用名单与基准，读取失败不继续删除', async () => {
  const value = { checksum: 'instruction-hash', presets: [{ resourceId: 'preset/demo', name: 'Demo', checksum: 'preset-hash' }] }
  const prepare = vi.fn(async () => ({ ok: true as const, value }))
  const remove = vi.fn()
  const services = createInstructionServices({ prepareDeleteLibraryInstruction: prepare, deleteLibraryInstruction: remove })
  expect(await services.prepareRemove!('instruction/demo', 'path')).toEqual({ ok: true, value })
  expect(prepare).toHaveBeenCalledWith('instruction/demo', 'path')
  expect(remove).not.toHaveBeenCalled()
  const failed = createInstructionServices({ prepareDeleteLibraryInstruction: async () => { throw Error('failed') } })
  expect(await failed.prepareRemove!('instruction/demo', 'path')).toMatchObject({ ok: false, error: { code: 'operationFailed' } })
})

it('描述单独保存并保留基线，拒绝换行和超长输入', async () => {
  const save = vi.fn(async () => ({ ok: true as const, value: { body: 'keep', tags: [], checksum: 'next', description: '描述' } }))
  const services = createInstructionServices({ saveLibraryInstruction: save })
  const base = { resourceId: 'instruction/demo', path: '~/.ageneat/library/instructions/demo.md', expectedChecksum: 'before' }
  await services.save({ ...base, description: ' 描述 ' })
  expect(save).toHaveBeenLastCalledWith({ ...base, description: '描述' })
  for (const description of ['bad\nvalue', '中'.repeat(667)]) expect((await services.save({ ...base, description })).ok).toBe(false)
  expect(save).toHaveBeenCalledTimes(1)
  await services.save({ ...base, description: '' })
  expect(save).toHaveBeenLastCalledWith({ ...base, description: '' })
})


it('显示名称独立保存，保留身份并拒绝空值与多行', async () => {
  const save = vi.fn(async () => ({ ok: true as const, value: { body: 'keep', tags: [], checksum: 'next', name: 'Display' } }))
  const services = createInstructionServices({ saveLibraryInstruction: save })
  const base = { resourceId: 'instruction/demo', path: '~/.ageneat/library/instructions/demo.md', expectedChecksum: 'before' }
  await services.save({ ...base, name: ' Display ' })
  expect(save).toHaveBeenCalledWith({ ...base, name: 'Display' })
  for (const name of ['', 'bad\nname', 'x'.repeat(101)]) expect((await services.save({ ...base, name })).ok).toBe(false)
  expect(save).toHaveBeenCalledTimes(1)
})

it('新建指令规范化字段并拒绝无效名称', async () => {
  const create = vi.fn(async () => ({ ok: true as const, value: 'instruction/generated' }))
  const service = createInstructionServices({ createLibraryInstruction: create })
  const request = { name: ' Demo ', description: ' Note ', body: '# Keep', tags: [' a ', 'a'] }
  expect(await service.create!(request)).toEqual({ ok: true, value: 'instruction/generated' })
  expect(create).toHaveBeenCalledWith({ name: 'Demo', description: 'Note', body: '# Keep', tags: ['a'] })
  expect((await service.create!({ ...request, name: ' ' })).ok).toBe(false)
  expect(create).toHaveBeenCalledTimes(1)
})
