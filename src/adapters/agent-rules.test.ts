import { describe, expect, it } from 'vitest'
import boundaries from './agent-boundaries.json'
import discovery from './agent-discovery.json'
import { claudeRules, codexRules, sharedSkillRules, pathSuffixPattern, skillEntryRoot } from './agent-rules'
import { ClaudeAdapter } from './claude/adapter'
import { CodexAdapter } from './codex/adapter'
import { SharedSkillAdapter } from './shared-skill-source/adapter'
import type { ProjectSnapshot } from '../contracts/project-write'
import type { InstructionType } from '../contracts/instruction-type'

const within = (path: string, root: string) => path === root || path.startsWith(`${root}/`)
const safe = (path: string) => path.length > 0 && !path.includes('\\') && path.split('/').every(part => part !== '' && part !== '.' && part !== '..')
const bytes = (value: string) => [...new TextEncoder().encode(value)]

for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) describe(`${adapter.agentId} 规则契约`, () => {
  const rules = boundaries[adapter.agentId]
  it('提示词类型复用原生边界，固定主文件与自定义目录分开声明', () => {
    const types: readonly InstructionType[] = adapter.instructionTypes
    expect(new Set(types.map(type => type.id)).size).toBe(types.length)
    expect(types.map(type => type.id)).toEqual(adapter.agentId === 'claude' ? ['main', 'rule'] : ['main'])
    for (const scope of ['user', 'project'] as const) {
      const files = scope === 'user' ? rules.instructionFiles : rules.projectInstructionFiles
      const roots = scope === 'user' ? rules.instructionRoots : rules.projectInstructionRoots
      expect(types.find(type => type.id === 'main')?.targets[scope]).toEqual({
        kind: 'file', path: scope === 'user' ? adapter.userInstructionPath : adapter.projectInstructionPath,
      })
      for (const type of types) {
        const target = type.targets[scope]
        if (!target) continue
        expect(safe(target.path)).toBe(true)
        if (target.kind === 'file') expect(files).toContain(target.path)
        else {
          expect(roots).toContain(target.path)
          expect(target).toMatchObject({ extension: '.md', allowSubdirectories: true })
        }
      }
    }
    expect(adapter.createNewInstructionTargets()).toHaveLength(1)

  })
  it('实际扫描请求、自动导入及主文件位于声明的读取范围', () => {
    expect(discovery[adapter.agentId].configDirectory).toBe(rules.scanRoot)
    for (const kind of ['instruction', 'skill', 'mcp', 'plugin'] as const) {
      for (const path of adapter.createUserScanRequest(kind).relativePaths) {
        expect(safe(path)).toBe(true)
        expect(rules.roots.some(root => within(path, root))).toBe(true)
      }
    }
    expect(adapter.userImportPaths.skillRoot).toBe(rules.skillRoot)
    expect(adapter.projectImportPaths.skillRoot).toBe(rules.projectSkillRoot)
    expect(adapter.userImportPaths.mcpPaths).toEqual([rules.userMcpPath])
    expect(adapter.projectImportPaths.mcpPaths).toEqual([rules.projectMcpPath])
    expect(rules.userFiles).toContain(adapter.userInstructionPath)
    expect(rules.projectFiles).toContain(adapter.projectInstructionPath)
    for (const target of adapter.createNewInstructionTargets()) {
      expect(rules.userFiles).toContain(target.originalPath)
      expect(target.fileName).toBe(target.originalPath.split('/').at(-1))
    }
  })
  for (const scope of ['user', 'project'] as const) it(`${scope} 实际生成的写入不越界，兼容目录不变成默认目标`, () => {
    const files = scope === 'user' ? rules.userFiles : rules.projectFiles
    const root = scope === 'user' ? rules.skillRoot : rules.projectSkillRoot
    const snapshot: ProjectSnapshot = {
      input: { agentId: adapter.agentId, path: '/fixture', resources: [{ resourceId: 'skill/demo' }, { resourceId: 'mcp/demo' }] },
      projectId: 'fixture', lock: null, lockHash: null,
      files: [...files.map(path => ({ path, bytes: null, hash: null })), { path: `${root}/demo`, bytes: null, hash: null, directory: true }],
      resources: [
        { resourceId: 'skill/demo', kind: 'skill', files: [] },
        { resourceId: 'mcp/demo', kind: 'mcp', files: [{ path: 'resource-meta.json', hash: 'fixture', bytes: bytes(JSON.stringify({ name: 'demo', spec: { connection: { command: 'demo', args: [], type: 'stdio' } } })) }] },
      ],
    }
    const plan = adapter.createProjectPlan(snapshot, {}, scope)
    expect(plan.conflicts).toEqual([])
    expect(plan.writes.length).toBeGreaterThan(0)
    for (const write of plan.writes) expect(files).toContain(write.path)
    expect(plan.skills.map(skill => skill.path)).toEqual([`${root}/demo`])
    for (const compatible of rules.projectCompatibleSkillRoots) {
      expect(plan.skills.every(skill => !within(skill.path, compatible))).toBe(true)
    }
  })
})

it('所有路径声明均为安全相对路径，默认目标与读取范围一致', () => {
  for (const rules of [claudeRules, codexRules]) {
    for (const path of [...rules.roots, ...rules.userFiles, ...rules.projectFiles, ...rules.instructionFiles, ...rules.instructionRoots, ...rules.projectInstructionFiles, ...rules.projectInstructionRoots, ...rules.pluginRoots, ...rules.pluginManifestPaths, ...rules.projectCompatibleSkillRoots, rules.skillRoot, rules.projectSkillRoot]) expect(safe(path), path).toBe(true)
    expect(rules.instructionFiles).toContain(rules.userInstructionPath)
    expect(rules.projectInstructionFiles).toContain(rules.projectInstructionPath)
    expect(rules.mcpConfigPaths).toContain(rules.userMcpPath)
    expect(rules.mcpConfigPaths).toContain(rules.projectMcpPath)
    expect(rules.userFiles).toContain(rules.userMcpPath)
    expect(rules.projectFiles).toContain(rules.projectMcpPath)
    expect(rules.projectCompatibleSkillRoots).not.toContain(rules.projectSkillRoot)
  }
  const shared = new SharedSkillAdapter()
  expect(shared.createScanRequest().relativePaths).toEqual(sharedSkillRules.roots)
  expect(shared.autoImportRules.paths.skillRoot).toBe(sharedSkillRules.skillRoot)
  expect(codexRules.projectCompatibleSkillRoots).toContain(sharedSkillRules.skillRoot)
  expect(sharedSkillRules.nativeAgent).toBe(false)
})

it('路径匹配转义特殊字符，保持目录边界和原有子项识别', () => {
  const pattern = pathSuffixPattern('.agent+/skills', '/([^/]+)')
  expect(pattern.test('/home/.agent+/skills/demo')).toBe(true)
  expect(pattern.test('/home/xagent/skills/demo')).toBe(false)
  expect(skillEntryRoot('.codex/skills/demo/file', codexRules.projectSkillRoot)).toBe('.codex/skills/demo')
  expect(skillEntryRoot('.codex/skills-other/demo', codexRules.projectSkillRoot)).toBeNull()
})
