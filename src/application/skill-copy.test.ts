import { expect, it, vi } from 'vitest'
import { copyLibrarySkill, nextSkillCopyName, skillCopyNameError } from './skill-copy'
const skill = { id: 'skill/demo', name: 'demo', kind: 'skill', path: '~/.ageneat/library/skills/demo', tags: [], description: '' }
it('默认从02开始，跳过已有副本', () => {
  expect(nextSkillCopyName('demo', [skill])).toBe('demo-02')
  expect(nextSkillCopyName('demo', [skill, { ...skill, id: 'skill/demo-02', name: 'demo-02' }])).toBe('demo-03')
})
it('名称校验禁止空值、路径、重名及非规范字符', () => {
  for (const name of ['', '../demo', 'Hello', 'demo--02', 'demo']) expect(skillCopyNameError(name, [skill])).toBeTruthy()
  expect(skillCopyNameError('demo-02', [skill])).toBeUndefined()
})
it('仅复制可管理Skill，不改动原始条目', async () => {
  const write = vi.fn(async () => ({ ok: true as const, value: { resourceId: 'skill/demo-02', path: 'new' } }))
  await copyLibrarySkill(skill, 'demo-02', write)
  expect(write).toHaveBeenCalledWith({ resourceId: skill.id, path: skill.path, name: 'demo-02' })
  write.mockClear()
  expect((await copyLibrarySkill({ ...skill, access: 'readOnly' }, 'demo-02', write)).ok).toBe(false)
  expect(write).not.toHaveBeenCalled()
  expect(skill.name).toBe('demo')
})
it('默认名称合并连字符并为递增序号保留长度', () => {
  for (const name of ['Demo--Image', 'a'.repeat(128), `${'a'.repeat(124)}-long`, '中文']) {
    const candidate = nextSkillCopyName(name, [])
    expect(candidate.endsWith('-02')).toBe(true)
    expect(candidate.length).toBeLessThanOrEqual(128)
    expect(skillCopyNameError(candidate, [])).toBeUndefined()
    const next = nextSkillCopyName(name, [{ ...skill, name: candidate, id: `skill/${candidate}` }])
    expect(next.endsWith('-03')).toBe(true)
    expect(skillCopyNameError(next, [])).toBeUndefined()
  }
})
it('按具体原因反馈，不将大写误报为长度错误', () => {
  expect(skillCopyNameError('Baoyu-compress-image-03', [])).toContain('uppercase')
  expect(skillCopyNameError('baoyu-compress-image-03', [])).toBeUndefined()
  expect(skillCopyNameError('a'.repeat(129), [])).toContain('128')
  expect(skillCopyNameError('a b', [])).toContain('Spaces')
  expect(skillCopyNameError('a_b', [])).toContain('Only')
  expect(skillCopyNameError('-ab', [])).toContain('start or end')
  expect(skillCopyNameError('a--b', [])).toContain('consecutive')
})
