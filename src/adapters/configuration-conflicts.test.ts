import { isReapplyOnly, configurationChanges } from '../application/configuration-changes'
import { describe, expect, it } from 'vitest'
import { createProjectPlan as claude } from './claude/project-plan'
import { createProjectPlan as codex } from './codex/project-plan'
import type { ConfigurationScope, ProjectFile, ProjectSnapshot } from '../contracts/project-write'

const bytes = (value: string) => [...new TextEncoder().encode(value)]
const file = (path: string, content: string | null = null): ProjectFile => ({ path, bytes: content === null ? null : bytes(content), hash: content, })
const text = (value: number[] | null) => new TextDecoder().decode(new Uint8Array(value ?? []))
for (const agent of ['claude', 'codex'] as const) for (const scope of ['user', 'project'] as ConfigurationScope[]) {
  const plan = agent === 'claude' ? claude : codex
  const instruction = agent === 'claude' ? '.claude/CLAUDE.md' : scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md'
  const config = agent === 'codex' ? '.codex/config.toml' : scope === 'user' ? '.claude.json' : '.mcp.json'
  const skill = `.${agent}/skills/demo`
  function fixture(): ProjectSnapshot {
    return { input: { agentId: agent, path: '/work', resources: [{ resourceId: 'instruction/demo', order: 0 }, { resourceId: 'skill/demo' }, { resourceId: 'mcp/demo' }] }, projectId: 'id', lock: null, lockHash: null,
      files: [file(instruction, 'Old\n'), file(config), ...(agent === 'claude' ? [file('.claude/settings.json')] : []), { ...file(skill), hash: 'old-skill', directory: true }],
      resources: [{ resourceId: 'instruction/demo', kind: 'instruction', files: [file('content.md', 'New')] }, { resourceId: 'skill/demo', kind: 'skill', files: [{ ...file(''), hash: 'new-skill', directory: true }] }, { resourceId: 'mcp/demo', kind: 'mcp', files: [file('resource-meta.json', '{"name":"demo","spec":{"connection":{"command":"new"}}}')] }],
    }
  }
  describe(`${agent} ${scope} 共用冲突规则`, () => {
    it('独立选择保留指令和替换 Skill，保留项不登记为已应用', () => {
      const source = fixture()
      source.input.resources = source.input.resources.filter(ref => !ref.resourceId.startsWith('instruction/'))
      source.resources = source.resources.filter(resource => resource.kind !== 'instruction')
      const result = plan(source, { [`skill:${skill}`]: 'replace' }, scope)
      expect(result.conflicts).toEqual([])
      expect(result.writes.some(write => write.path === instruction)).toBe(false)
      expect(result.resources.map(resource => resource.resourceId)).toEqual(['skill/demo', 'mcp/demo'])
      expect(result.skills[0]).toMatchObject({ path: skill, replace: true })
    })
    it('已有 Lock 时仅改 Instruction 也必须进入 Apply，未编辑才是 No changes', () => {
      const source = fixture()
      source.input.resources = source.input.resources.filter(ref => ref.resourceId.startsWith('instruction/'))
      source.resources = source.resources.filter(ref => ref.kind === 'instruction')
      source.lock = { schemaVersion: '1.0', agentId: agent, projectId: 'id', updatedAt: '', resources: [], outputs: [] }
      source.input.instruction = { path: instruction, expectedHash: source.files[0].hash, keepExisting: true, removed: false }
      const make = () => plan(source, {}, scope)
      expect(make().resources).toEqual([])
      expect(isReapplyOnly(make())).toBe(false)
      expect(configurationChanges(make())).toContainEqual({ kind: 'instruction', added: 1, adopted: 0, removed: 0, retained: 0 })
      source.input.instruction.keepExisting = false
      expect(isReapplyOnly(make())).toBe(false)
      source.input.resources = []; source.resources = []
      expect(isReapplyOnly(make())).toBe(false)
      source.input.instruction.removed = true
      expect(isReapplyOnly(make())).toBe(false)
      source.input.instruction.removed = false
      source.input.instruction.keepExisting = true
      expect(isReapplyOnly(make())).toBe(true)
    })
    it('一次性组合支持追加、替换、留空与删除，不持久化 Instruction 引用', () => {
      const source = fixture()
      source.input.instruction = { path: instruction, expectedHash: source.files[0].hash, keepExisting: true, removed: false }
      const make = () => plan(source, { [`skill:${skill}`]: 'keep' }, scope)
      expect(make().conflicts).toEqual([])
      expect(text(make().writes.find(write => write.path === instruction)!.bytes)).toBe('Old\n\nNew\n')
      expect(make().resources.some(ref => ref.resourceId.startsWith('instruction/'))).toBe(false)
      source.input.instruction.keepExisting = false
      expect(text(make().writes.find(write => write.path === instruction)!.bytes)).toBe('New\n')
      source.resources = source.resources.filter(resource => resource.kind !== 'instruction')
      source.input.resources = source.input.resources.filter(ref => !ref.resourceId.startsWith('instruction/'))
      expect(make().writes.find(write => write.path === instruction)!.bytes).toEqual([])
      source.input.instruction.removed = true
      expect(make().writes.find(write => write.path === instruction)!.bytes).toBeNull()
      source.files[0].hash = 'external-change'
      expect(make).toThrow()
    })
    it('明确删除 Modified Skill 可生成删除计划，恢复后仍保留原基线', () => {
      const source = fixture()
      source.lock = { schemaVersion: '1.0', agentId: agent, projectId: 'id', updatedAt: '', resources: [{ resourceId: 'skill/demo' }], outputs: [{ path: skill, hash: 'baseline', ownedKeys: [] }] }
      source.input.resources = source.input.resources.filter(ref => ref.resourceId !== 'skill/demo')
      source.resources = source.resources.filter(resource => resource.kind !== 'skill')
      source.input.removedResources = ['skill/demo']
      const result = plan(source, {}, scope)
      expect(result.skills).toContainEqual({ resourceId: null, path: skill, replace: true })
      expect(result.retainedPaths).not.toContain(skill)
      source.input.removedResources = []
      expect(plan(source, {}, scope).retainedPaths).toContain(skill)
    })
    it('Modified 即使取消选择也保留旧引用与基线，其他文件继续写入', () => {
      const source = fixture()
      source.lock = { schemaVersion: '1.0', agentId: agent, projectId: 'id', updatedAt: '', resources: [{ resourceId: 'skill/demo' }], outputs: [{ path: skill, hash: 'baseline', ownedKeys: [] }] }
      source.input.resources = source.input.resources.filter(resource => resource.resourceId !== 'skill/demo')
      source.resources = source.resources.filter(resource => resource.kind !== 'skill')
      const result = plan(source, { [`instruction:${instruction}`]: 'replace' }, scope)
      expect(result.retainedPaths).toEqual([skill])
      expect(result.resources).toContainEqual({ resourceId: 'skill/demo' })
      expect(result.skills).toEqual([])
      expect(result.writes.some(write => write.path === config)).toBe(true)
      expect(source.lock.outputs[0].hash).toBe('baseline')
    })
    it('共享配置文件 Modified 时跳过解析并保留，未修改文件仍可应用', () => {
      const source = fixture()
      source.files[1] = file(config, 'externally edited, invalid syntax')
      source.lock = { schemaVersion: '1.0', agentId: agent, projectId: 'id', updatedAt: '', resources: [{ resourceId: 'mcp/old' }], outputs: [{ path: config, hash: 'baseline', ownedKeys: ['old'] }] }
      const result = plan(source, { [`instruction:${instruction}`]: 'replace', [`skill:${skill}`]: 'keep' }, scope)
      expect(result.retainedPaths).toContain(config)
      expect(result.writes.some(write => write.path === config)).toBe(false)
      expect(result.resources.map(resource => resource.resourceId)).toEqual(['skill/demo', 'mcp/old'])
    })
    it('同内容无需确认；MCP 比较忽略对象键顺序', () => {
      const source = fixture()
      source.files[0] = file(instruction, 'New\n')
      source.files.find(target => target.path === skill)!.hash = 'new-skill'
      source.files[1] = file(config, agent === 'claude' ? '{"mcpServers":{"demo":{"args":[],"command":"new"}}}' : '[mcp_servers.demo]\nargs = []\ncommand = "new"\n')
      source.resources[2].files[0] = file('resource-meta.json', '{"name":"demo","spec":{"connection":{"command":"new","args":[]}}}')
      expect(plan(source, {}, scope).conflicts).toEqual([])
    })
    it('MCP 保留单项不改变原配置，登记引用和预期条目', () => {
      const source = fixture()
      source.input.resources = [{ resourceId: 'mcp/demo' }]
      source.resources = source.resources.filter(resource => resource.kind === 'mcp')
      source.files[1] = file(config, agent === 'claude' ? '{"mcpServers":{"demo":{"command":"old"}},"other":true}' : '# Keep\n[mcp_servers.demo]\ncommand = "old"\n')
      const result = plan(source, { 'mcp:demo': 'keep' }, scope)
      expect(result.conflicts).toEqual([])
      expect(result.resources).toEqual([{ resourceId: 'mcp/demo' }])
      expect(result.writes[0].bytes).toEqual(source.files[1].bytes)
      expect(result.writes[0].entries?.[0].value).toEqual({ command: 'new' })
    })
  })
}
