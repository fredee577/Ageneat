import { expect, it, vi } from 'vitest'
import { completeInitializationWithSharedSkills } from './initialization-workflow'
it('初始化结束前登记共享 Lock，失败不标记初始化完成', async () => {
  const calls: string[] = []
  const completeInitialization = vi.fn(async () => { calls.push('complete'); return { ok: true as const, value: undefined } })
  await completeInitializationWithSharedSkills({ initializeSharedSkills: async () => { calls.push('shared'); return { ok: true, value: undefined } }, completeInitialization })
  expect(calls).toEqual(['shared', 'complete'])
  completeInitialization.mockClear()
  const failed = { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
  expect(await completeInitializationWithSharedSkills({ initializeSharedSkills: async () => failed, completeInitialization })).toEqual(failed)
  expect(completeInitialization).not.toHaveBeenCalled()
})
