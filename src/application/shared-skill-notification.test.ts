import { expect, it } from 'vitest'
import { createSharedSkillNotification, sharedSkillNotification } from './shared-skill-notification'

it('首次扫描建立基线，增加后持续提示直到查看', () => {
  const state = createSharedSkillNotification()
  expect(state.observe(3)).toBe(false)
  expect(state.observe(4)).toBe(true)
  expect(state.observe(4)).toBe(true)
  expect(state.observe(null)).toBe(true)
  state.acknowledge()
  expect(state.observe(4)).toBe(false)
})
it('减少更新基线，后续增加仍提示', () => {
  const state = createSharedSkillNotification()
  state.observe(3)
  expect(state.observe(1)).toBe(false)
  expect(state.observe(2)).toBe(true)
})
it('查看与主动编辑期间的数量增加不提示，后续外部增加仍提示', () => {
  const state = createSharedSkillNotification()
  state.observe(1)
  expect(state.observe(3, true)).toBe(false)
  expect(state.observe(3)).toBe(false)
  expect(state.observe(4)).toBe(true)
  expect(state.observe(4, true)).toBe(false)
})
it('同一服务跨页面保留基线，服务之间隔离', () => {
  const service = {}
  sharedSkillNotification(service).observe(2)
  expect(sharedSkillNotification(service).observe(3)).toBe(true)
  expect(sharedSkillNotification({}).observe(3)).toBe(false)
})
