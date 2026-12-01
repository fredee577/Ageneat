import { describe, it, expect } from 'vitest'
import { createInstructionFiles, mergePendingInstructionFiles, reconcileInstructionModules, moveInstructionBlock, nextInstructionPath, planInstructionFiles } from './instruction-files'
import { instructionTypes } from '../adapters/claude/instruction-types'
import { configurationChanges, isReapplyOnly } from './configuration-changes'
import type { ProjectSnapshot, ProjectPlan, InstructionFileDraft } from '../contracts/project-write'
const bytes = (value: string) => [...new TextEncoder().encode(value)]
const source = { path: '.claude/CLAUDE.md', hash: 'original', bytes: bytes('Original\n') }
const rule: InstructionFileDraft = { path: '.claude/rules/rules.md', expectedHash: null, removed: false, blocks: [] }

it('新模块加入最新文件，移动不会复制，移除最新文件后回到主文件', () => {
  let files = reconcileInstructionModules([...createInstructionFiles([source]), rule], ['instruction/a', 'instruction/b'], rule.path)
  expect(files[0].blocks).toHaveLength(1)
  expect(files[1].blocks).toHaveLength(2)
  files = moveInstructionBlock(files, rule.path, 0, source.path, 0)
  expect(files[0].blocks[0]).toEqual({ kind: 'resource', resourceId: 'instruction/a' })
  expect(files[1].blocks).toEqual([{ kind: 'resource', resourceId: 'instruction/b' }])
  files[1].removed = true
  files = reconcileInstructionModules(files, ['instruction/a', 'instruction/b', 'instruction/c'], rule.path)
  expect(files[0].blocks.at(-1)).toEqual({ kind: 'resource', resourceId: 'instruction/c' })
  expect(nextInstructionPath('.claude/rules', files)).toBe('.claude/rules/rules-2.md')
})

for (const scope of ['project', 'user'] as const) describe(scope, () => {
  function snapshot(): ProjectSnapshot {
    return { input: { path: '/project', agentId: 'claude', resources: [{ resourceId: 'instruction/a', order: 0 }], instructionFiles: [
      { path: source.path, expectedHash: source.hash, removed: false, blocks: [] },
      { ...rule, blocks: [{ kind: 'resource', resourceId: 'instruction/a' }, { kind: 'existing', path: source.path, expectedHash: source.hash }] },
    ] }, files: [{ ...source }, { path: rule.path, hash: null, bytes: null }], resources: [{ resourceId: 'instruction/a', kind: 'instruction', files: [{ path: 'content.md', hash: 'new', bytes: bytes('---\r\nname: A\r\n---\r\nFirst\r\nSecond') }] }], projectId: 'test', lock: null, lockHash: null }
  }
  it('跨文件移动原文并按指定顺序拼接，检测实际变更', () => {
    const input = snapshot(), writes: ProjectPlan['writes'] = []
    planInstructionFiles(input, instructionTypes, scope, (path, bytes) => writes.push({ path, bytes, ownedKeys: [] }))
    expect(writes).toEqual([{ path: source.path, bytes: [], ownedKeys: [] }, { path: rule.path, bytes: bytes('First\r\nSecond\n\nOriginal\n'), ownedKeys: [] }])
    const plan = { snapshot: input, writes, skills: [], resources: [] }
    expect(isReapplyOnly(plan)).toBe(false)
    expect(configurationChanges(plan).some(change => change.kind === 'instruction')).toBe(true)
  })
  it('拒绝路径越界、重名、过期目标和重复内容块', () => {
    const run = (input: ProjectSnapshot) => planInstructionFiles(input, instructionTypes, scope, () => {})
    const invalid = snapshot(); invalid.input.instructionFiles![1].path = '.claude/rules/../settings.json'; expect(() => run(invalid)).toThrow()
    const stale = snapshot(); stale.files[0].hash = 'changed'; expect(() => run(stale)).toThrow()
    const duplicate = snapshot(); duplicate.input.instructionFiles![0].blocks = [{ kind: 'existing', path: source.path, expectedHash: source.hash }]; expect(() => run(duplicate)).toThrow()
  })
})

it('改名保留原文来源和删除基准，拒绝重名与无效文件名', async () => {
  const { renameInstructionFile } = await import('./instruction-files')
  const files = createInstructionFiles([{ ...source, path: rule.path }])
  const renamed = renameInstructionFile(files, rule.path, 'team.md')
  expect(renamed.ok).toBe(true)
  if (!renamed.ok) return
  expect(renamed.value.files[0]).toMatchObject({ path: '.claude/rules/team.md', expectedHash: null, blocks: [{ kind: 'existing', path: rule.path }] })
  expect(renamed.value.files[1]).toMatchObject({ path: rule.path, removed: true, expectedHash: source.hash })
  for (const name of ['../outside.md', 'CON.md', 'file?.md', '.hidden.md', 'name..md']) expect(renameInstructionFile(files, rule.path, name).ok).toBe(false)
  expect(renameInstructionFile([...files, { ...rule, path: '.claude/rules/team.md' }], rule.path, 'TEAM.md').ok).toBe(false)
})

it('选择目录后保留预先添加的模块、文件分组，并保留磁盘原文', () => {
  const main = { ...source, bytes: null, hash: null }
  let pending = reconcileInstructionModules(createInstructionFiles([main]), ['instruction/a'])
  expect(pending[0].blocks).toEqual([{ kind: 'resource', resourceId: 'instruction/a' }])
  pending = reconcileInstructionModules([...pending, rule], ['instruction/a', 'instruction/b'], rule.path)
  const merged = mergePendingInstructionFiles([source], pending)
  expect(merged[0].expectedHash).toBe('original')
  expect(merged[0].blocks).toEqual([{ kind: 'existing', path: source.path, expectedHash: 'original' }, { kind: 'resource', resourceId: 'instruction/a' }])
  expect(merged[1].blocks).toEqual([{ kind: 'resource', resourceId: 'instruction/b' }])
  expect(mergePendingInstructionFiles([source, { path: rule.path, bytes: bytes('Rule'), hash: 'rule' }], pending)[1].blocks).toHaveLength(2)
})
