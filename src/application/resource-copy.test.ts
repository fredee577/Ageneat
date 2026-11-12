import { expect, it, vi } from 'vitest'
import { copyLibraryResource, nextResourceCopyName, resourceCopyNameError } from './resource-copy'
const skill = { id: 'skill/demo', name: 'demo', kind: 'skill', path: '~/.ageneat/library/skills/demo', tags: [], description: '' }
it('默认从02开始，跳过已有副本', () => {
  expect(nextResourceCopyName('demo', [skill])).toBe('demo-02')
  expect(nextResourceCopyName('demo', [skill, { ...skill, id: 'skill/demo-02', name: 'demo-02' }])).toBe('demo-03')
})
it('名称校验禁止空值、路径、重名及非规范字符', () => {
  for (const name of ['', '../demo', 'Hello', 'demo--02', 'demo']) expect(resourceCopyNameError(name, [skill])).toBeTruthy()
  expect(resourceCopyNameError('demo-02', [skill])).toBeUndefined()
})
it('仅复制可管理Skill，不改动原始条目', async () => {
  const write = vi.fn(async () => ({ ok: true as const, value: { resourceId: 'skill/demo-02', path: 'new' } }))
  await copyLibraryResource(skill, 'demo-02', write)
  expect(write).toHaveBeenCalledWith({ resourceId: skill.id, path: skill.path, name: 'demo-02' })
  write.mockClear()
  expect((await copyLibraryResource({ ...skill, access: 'readOnly' }, 'demo-02', write)).ok).toBe(false)
  expect(write).not.toHaveBeenCalled()
  expect(skill.name).toBe('demo')
})
it('默认名称合并连字符并为递增序号保留长度', () => {
  for (const name of ['Demo--Image', 'a'.repeat(128), `${'a'.repeat(124)}-long`, '中文']) {
    const candidate = nextResourceCopyName(name, [])
    expect(candidate.endsWith('-02')).toBe(true)
    expect(candidate.length).toBeLessThanOrEqual(128)
    expect(resourceCopyNameError(candidate, [])).toBeUndefined()
    const next = nextResourceCopyName(name, [{ ...skill, name: candidate, id: `skill/${candidate}` }])
    expect(next.endsWith('-03')).toBe(true)
    expect(resourceCopyNameError(next, [])).toBeUndefined()
  }
})
it('按具体原因反馈，不将大写误报为长度错误', () => {
  expect(resourceCopyNameError('Baoyu-compress-image-03', [])).toContain('uppercase')
  expect(resourceCopyNameError('baoyu-compress-image-03', [])).toBeUndefined()
  expect(resourceCopyNameError('a'.repeat(129), [])).toContain('128')
  expect(resourceCopyNameError('a b', [])).toContain('Spaces')
  expect(resourceCopyNameError('a_b', [])).toContain('Only')
  expect(resourceCopyNameError('-ab', [])).toContain('start or end')
  expect(resourceCopyNameError('a--b', [])).toContain('consecutive')
})

it('MCP 从01编号、跳过归档同名项，Readonly 不调用复制', async () => {
  const mcp = { ...skill, kind: 'mcp', id: 'mcp/demo', path: '~/.ageneat/library/mcp/demo' }
  expect(nextResourceCopyName('demo', [mcp], 'mcp')).toBe('demo-01')
  const occupied = { ...mcp, id: 'mcp/demo-01', name: 'demo-01', archivedAt: '2026-11-08' }
  expect(nextResourceCopyName('demo', [mcp, occupied], 'mcp')).toBe('demo-02')
  expect(resourceCopyNameError('demo-01', [occupied], 'mcp')).toBeTruthy()
  const write = vi.fn(async () => ({ ok: true as const, value: { resourceId: 'mcp/demo-01', path: 'new' } }))
  expect((await copyLibraryResource(mcp, 'demo-01', write)).ok).toBe(true)
  expect(write).toHaveBeenCalledWith({ resourceId: 'mcp/demo', path: mcp.path, name: 'demo-01' })
  write.mockClear()
  expect((await copyLibraryResource({ ...mcp, access: 'readOnly' }, 'demo-01', write)).ok).toBe(false)
  expect(write).not.toHaveBeenCalled()
})

it('拒绝 Windows 保留名，允许相似的普通名称', () => {
  for (const name of ['con', 'nul', 'aux', 'com1', 'lpt9']) expect(resourceCopyNameError(name, [])).toContain('Windows')
  for (const name of ['console', 'com10', 'con-02']) expect(resourceCopyNameError(name, [])).toBeUndefined()
})
