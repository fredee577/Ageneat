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
