import { describe, expect, it } from 'vitest'
import { defaultResourcePickerCategory } from './new-project-page'

describe('defaultResourcePickerCategory', () => {
  it('优先选择 Skill，其他一级分类仅作为回退', () => {
    expect(defaultResourcePickerCategory([{ kind: 'preset' }, { kind: 'instruction' }, { kind: 'skill' }], 'project')).toBe('skill')
    expect(defaultResourcePickerCategory([{ kind: 'preset' }, { kind: 'instruction' }], 'project')).toBe('preset')
  })
})
