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
