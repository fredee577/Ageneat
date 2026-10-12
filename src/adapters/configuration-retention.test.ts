import { describe, expect, it } from 'vitest'
import { stringify } from 'smol-toml'
import { createProjectPlan as claudePlan, configurationModifiedResources as claudeModified } from './claude/project-plan'
import { createProjectPlan as codexPlan, configurationModifiedResources as codexModified } from './codex/project-plan'
import type { ConfigurationScope, ProjectFile, ProjectPlan, ProjectSnapshot } from '../contracts/project-write'

const bytes = (value: string) => [...new TextEncoder().encode(value)]
const file = (path: string, text: string | null): ProjectFile => ({ path, bytes: text === null ? null : bytes(text), hash: text === null ? null : text, })
for (const agent of ['claude', 'codex'] as const) for (const scope of ['user', 'project'] as ConfigurationScope[]) {
  describe(`${agent} ${scope} 保留冲突资源`, () => {
    const plan = agent === 'claude' ? claudePlan : codexPlan
    const modified = agent === 'claude' ? claudeModified : codexModified
    const configPath = agent === 'codex' ? '.codex/config.toml' : scope === 'user' ? '.claude.json' : '.mcp.json'
    const field = agent === 'codex' ? 'mcp_servers' : 'mcpServers'
    const encode = (servers: Record<string, unknown>) => agent === 'codex' ? stringify({ [field]: servers }) : JSON.stringify({ [field]: servers })
    const make = (): ProjectSnapshot => ({ input: { path: '/project', agentId: agent, resources: [{ resourceId: 'mcp/demo' }, { resourceId: 'mcp/search' }] }, projectId: 'id', lock: null, lockHash: null,
      files: [file(configPath, encode({ demo: { command: 'local' }, search: { command: 'search' } }))],
      resources: ['demo', 'search'].map(name => ({ resourceId: `mcp/${name}`, kind: 'mcp', files: [file('resource-meta.json', JSON.stringify({ name, spec: { connection: { command: name } } }))] })),
    })
    const applied = (source: ProjectSnapshot, result: ProjectPlan): ProjectSnapshot => ({ ...source, lock: {
      schemaVersion: '1.0', agentId: agent, projectId: 'id', updatedAt: '', resources: result.resources,
      outputs: result.writes.map(write => ({ path: write.path, ...(write.trackHash === false ? {} : { hash: 'saved' }), ownedKeys: write.ownedKeys, entries: write.entries })),
    }, files: result.writes.map(write => ({ ...write, hash: 'saved' })) })

    it('Keep existing 登记预期条目，保留本地内容，仅该 MCP 标记 Modified', () => {
      const source = make()
      const result = plan(source, { 'mcp:demo': 'keep' }, scope)
      expect(result.resources).toEqual(source.input.resources)
      expect(result.conflicts).toEqual([])
      expect(result.writes[0].bytes).toEqual(source.files[0].bytes)
      expect(result.writes[0].entries?.find(entry => entry.resourceId === 'mcp/demo')?.value).toEqual({ command: 'demo' })
      const next = applied(source, result)
      expect(modified(next, scope)).toEqual(['mcp/demo'])
      next.resources[0].files[0] = file('resource-meta.json', JSON.stringify({ name: 'demo', spec: { connection: { command: 'library-update' } } }))
      next.input.resources = [{ resourceId: 'mcp/search' }]
      const repeat = plan(next, {}, scope)
      expect(repeat.conflicts).toEqual([])
      expect(repeat.resources).toContainEqual({ resourceId: 'mcp/demo' })
      expect(repeat.writes[0].bytes).toEqual(next.files[0].bytes)
      expect(repeat.writes[0].entries).toEqual(result.writes[0].entries)
    })

    it('正常写入后只修改一个 MCP，另一个仍可更新，缺失不标记 Modified', () => {
      const source = make()
      const next = applied(source, plan(source, { 'mcp:demo': 'replace' }, scope))
      next.files[0] = file(configPath, encode({ demo: { command: 'external' }, search: { command: 'search' } }))
      expect(modified(next, scope)).toEqual(['mcp/demo'])
      next.resources[1].files[0] = file('resource-meta.json', JSON.stringify({ name: 'search', spec: { connection: { command: 'updated' } } }))
      const result = plan(next, {}, scope)
      expect(result.conflicts).toEqual([])
      const content = new TextDecoder().decode(new Uint8Array(result.writes[0].bytes!))
      expect(content).toContain('external')
      expect(content).toContain('updated')
      next.files[0] = file(configPath, encode({ search: { command: 'search' } }))
      expect(modified(next, scope)).toEqual([])
    })

    it('MCP 仅保存条目基线，格式或无关字段变化不标记 Modified', () => {
      const source = make()
      const result = plan(source, { 'mcp:demo': 'replace' }, scope)
      expect(result.writes[0].trackHash).toBe(false)
      const next = applied(source, result)
      expect(next.lock!.outputs[0].hash).toBeUndefined()
      const original = new TextDecoder().decode(new Uint8Array(next.files[0].bytes!))
      next.files[0] = file(configPath, agent === 'codex' ? `model = "external"\n${original}` : JSON.stringify({ ...JSON.parse(original), other: true }, null, 2))
      expect(modified(next, scope)).toEqual([])
    })

    it('Skill Keep existing 生成只登记计划且保留资源引用', () => {
      const source = make()
      source.input.resources = [{ resourceId: 'skill/demo' }]
      source.resources = [{ resourceId: 'skill/demo', kind: 'skill', files: [{ path: '', hash: 'library', bytes: null, directory: true }] }]
      const path = `.${agent}/skills/demo`
      source.files.push({ path, hash: 'local', bytes: null, directory: true })
      const result = plan(source, { [`skill:${path}`]: 'keep' }, scope)
      expect(result.resources).toEqual(source.input.resources)
      expect(result.skills).toEqual([{ path, resourceId: 'skill/demo', replace: false, keepExisting: true }])
      source.lock = { schemaVersion: '1.0', projectId: 'id', agentId: agent, updatedAt: '', resources: result.resources, outputs: [{ path, hash: 'local', expectedHash: 'library', ownedKeys: [] }] }
      expect(modified(source, scope)).toEqual(['skill/demo'])
      const repeat = plan(source, {}, scope)
      expect(repeat.skills).toEqual([])
      expect(repeat.retainedPaths).toContain(path)
    })
  })
}
