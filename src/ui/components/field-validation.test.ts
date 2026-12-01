import { afterEach, expect, it, vi } from 'vitest'
import { notifyFieldError } from './field-validation'

afterEach(() => vi.unstubAllGlobals())
it.each([false, true])('错误字段聚焦，减少动态效果为 %s 时遵循系统偏好', reduced => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
  const field = { focus: vi.fn(), animate: vi.fn() }
  notifyFieldError(field as unknown as HTMLElement)
  expect(field.focus).toHaveBeenCalledOnce()
  expect(field.animate).toHaveBeenCalledTimes(reduced ? 0 : 1)
})
it('未挂载字段不触发提醒', () => {
  expect(() => notifyFieldError(null)).not.toThrow()
})
