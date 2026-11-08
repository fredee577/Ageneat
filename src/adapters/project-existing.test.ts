import { expect, it } from 'vitest'
import { ClaudeAdapter } from './claude/adapter'
import { CodexAdapter } from './codex/adapter'
import type { ProjectResourceInspection } from '../contracts/project-existing'
import type { ProjectSnapshot } from '../contracts/project-write'
const bytes = (s: string) => [...new TextEncoder().encode(s)]
for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
  const claude = adapter.agentId === 'claude'
  const root = claude ? '.claude/skills' : '.codex/skills'
  const path = claude ? '.mcp.json' : '.codex/config.toml'
  const content = claude ? '{"mcpServers":{"same":{"command":"same"},"changed":{"command":"local"},"missing":{"command":"new"}}}' : '[mcp_servers.same]\ncommand="same"\n[mcp_servers.changed]\ncommand="local"\n[mcp_servers.missing]\ncommand="new"\n'
  const inspection: ProjectResourceInspection = { lock: null, libraryLinkedSkills: [`${root}/same`], skillMetrics: Object.fromEntries(['same', 'changed', 'missing'].map(name => [`${root}/${name}`, { skillTotalBytes: 2048, preloadBytes: 400, fullLoadBytes: 1024, extraFileCount: 1 }])), files: [
    { path, hash: 'config', bytes: bytes(content) },
    ...['same', 'changed', 'missing'].map(name => ({ path: `${root}/${name}`, hash: `link:${name}`, contentHash: name === 'same' ? 'same-content' : 'local-content', target: '/outside', directTarget: '/outside', directory: true, bytes: null })),
  ], resources: [
    ...['same', 'changed'].map(name => ({ kind: 'mcp', resourceId: `mcp/${name}`, files: [{ path: 'resource-meta.json', hash: name, bytes: bytes(JSON.stringify({ name, spec: { connection: { command: name } } })) }] })),
    ...['same', 'changed'].map(name => ({ kind: 'skill', resourceId: `skill/${name}`, files: [{ path: `.ageneat/library/skills/${name}`, hash: `${name}-content`, bytes: null, directory: true }] })),
  ] }
  it(`${adapter.agentId}: 原生 Skill/MCP 状态按 Library 内容判断`, () => {
    const rows = adapter.existingProjectResources(inspection)
    expect(rows.map(r => r.status)).toEqual(['existing', 'modified', 'notInLibrary', 'existing', 'modified', 'notInLibrary'])
    expect(rows[0].symlink).toBe(true)
    expect(rows[0].target).toBe('/outside')
    expect(rows.slice(0, 3).map(row => row.linkedToLibrary)).toEqual([true, false, false])
    expect(rows.slice(0, 3).map(row => row.skillMetrics?.skillTotalBytes)).toEqual([2048, 2048, 2048])
    const lock = { schemaVersion: '1.0', projectId: 'p', agentId: adapter.agentId, updatedAt: '', resources: [{ resourceId: 'skill/same' }, { resourceId: 'mcp/same' }], outputs: [{ path, ownedKeys: ['same'], entries: [{ resourceId: 'mcp/same', keyPath: [claude ? 'mcpServers' : 'mcp_servers', 'same'], value: { command: 'same' } }] }] }
    expect(adapter.existingProjectResources({ ...inspection, lock }).filter(r => !r.managed).map(r => r.name)).toEqual(['changed', 'missing', 'changed', 'missing'])
  })
  it(`${adapter.agentId}: 同时发现兼容路径，同名原生优先，新增写入仅原生路径`, () => {
    const compatible = { path: '.agents/skills/compatible', hash: 'local', contentHash: 'local', directory: true, bytes: null }
    const rows = adapter.existingProjectResources({ ...inspection, files: [compatible, { ...compatible, path: '.agents/skills/same' }, ...inspection.files] })
    expect(rows.filter(row => row.resourceId === 'skill/same').map(row => row.path)).toEqual([`${root}/same`])
    expect(rows.find(row => row.name === 'compatible')?.path).toBe(claude ? undefined : compatible.path)
    const snapshot: ProjectSnapshot = { input: { path: '/project', agentId: adapter.agentId, resources: [{ resourceId: 'skill/compatible' }] }, projectId: 'p', lock: null, lockHash: null, files: [{ path, hash: null, bytes: null }, { path: `${root}/compatible`, hash: null, bytes: null }], resources: [{ kind: 'skill', resourceId: 'skill/compatible', files: [{ path: '.ageneat/library/skills/compatible', hash: 'local', directory: true, bytes: null }] }] }
    expect(adapter.createProjectPlan(snapshot).skills.map(skill => skill.path)).toEqual([`${root}/compatible`])
  })
  it(`${adapter.agentId}: 删除未纳管 MCP 保留其他条目且不建立归属`, () => {
    const snapshot: ProjectSnapshot = { input: { path: '/project', agentId: adapter.agentId, resources: [], existingResources: [{ kind: 'mcp', name: 'missing', path, expectedHash: 'config', resourceId: 'mcp/missing', action: 'remove' }] }, projectId: 'p', lock: null, lockHash: null, files: inspection.files, resources: [] }
    const plan = adapter.createProjectPlan(snapshot)
    expect(plan.writes).toHaveLength(1)
    expect(plan.resources).toEqual([])
    const remaining = adapter.existingProjectResources({ ...inspection, files: inspection.files.map(f => f.path === path ? { ...f, bytes: plan.writes[0].bytes } : f) })
    expect(remaining.filter(r => r.kind === 'mcp').map(r => r.name)).toEqual(['same', 'changed'])
  })
}
