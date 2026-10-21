import { expect, it } from 'vitest'
import { parse } from 'smol-toml'
import { ClaudeAdapter } from './claude/adapter'
import { CodexAdapter } from './codex/adapter'
import type { ProjectSnapshot } from '../contracts/project-write'

for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
  it(`${adapter.agentId}: 保留 Existing 不写入，删除合并 MCP 写入且不纳管`, () => {
    const claude = adapter.agentId === 'claude'
    const path = claude ? '.claude/settings.json' : '.codex/config.toml'
    const content = claude ? '{"enabledPlugins":{"remove":false,"keep":true},"other":42}' : "# keep comment\nmodel='keep'\n[plugins.remove]\nenabled=false\n[plugins.keep]\nenabled=true\ncustom=42\n[mcp_servers.existing]\ncommand='keep'\n"
    const bytes = (s: string) => [...new TextEncoder().encode(s)]
    const snapshot: ProjectSnapshot = { input: { path: '/p', agentId: adapter.agentId, resources: [] }, lock: null, lockHash: null, projectId: 'p', resources: [], files: [{ path, hash: 'hash', bytes: bytes(content) }, { path: claude ? '.claude/CLAUDE.md' : 'AGENTS.md', hash: null, bytes: null }, ...(claude ? [{ path: '.mcp.json', hash: null, bytes: null }] : [])] }
    expect(adapter.createProjectPlan(snapshot).writes).toEqual([])
    snapshot.input.pluginRemoval = { path, expectedHash: 'hash', identifiers: ['remove'] }
    const plan = adapter.createProjectPlan(snapshot)
    expect(plan.resources).toEqual([])
    expect(plan.writes).toHaveLength(1)
    expect(plan.writes[0].ownedKeys).toEqual([])
    const text = new TextDecoder().decode(new Uint8Array(plan.writes[0].bytes!))
    expect(claude ? JSON.parse(text) : parse(text)).toEqual(claude ? { enabledPlugins: { keep: true }, other: 42 } : { model: 'keep', plugins: { keep: { enabled: true, custom: 42 } }, mcp_servers: { existing: { command: 'keep' } } })
    if (!claude) expect(text).toContain('# keep comment')
    snapshot.input.resources = [{ resourceId: 'mcp/new' }]
    snapshot.resources = [{ resourceId: 'mcp/new', kind: 'mcp', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: bytes('{"name":"new","spec":{"connection":{"command":"new"}}}') }] }]
    const combined = adapter.createProjectPlan(snapshot)
    expect(combined.writes.filter(write => write.path === path)).toHaveLength(1)
    snapshot.input.pluginRemoval.expectedHash = 'stale'
    expect(() => adapter.createProjectPlan(snapshot)).toThrow()
  })
}

for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
  it(`${adapter.agentId}: 原生 Plugin 纳管、再次保留与删除均不影响其他字段`, () => {
    const claude = adapter.agentId === 'claude'
    const path = claude ? '.claude/settings.json' : '.codex/config.toml'
    const content = claude ? '{"enabledPlugins":{"demo@market":false,"other":true},"extra":42}' : '# comment\n[plugins."demo@market"]\nenabled=false\ncustom=42\n[plugins.other]\nenabled=true\n[mcp_servers.keep]\ncommand="keep"\n'
    const bytes = [...new TextEncoder().encode(content)]
    const snapshot: ProjectSnapshot = { input: { path: '/p', agentId: adapter.agentId, resources: [], pluginRemoval: { path, expectedHash: 'hash', identifiers: [], retainedIdentifiers: ['demo@market'] } }, lock: null, lockHash: null, projectId: 'p', resources: [], files: [{ path, hash: 'hash', bytes }, { path: claude ? '.claude/CLAUDE.md' : 'AGENTS.md', hash: null, bytes: null }, ...(claude ? [{ path: '.mcp.json', hash: null, bytes: null }] : [])] }
    expect(() => adapter.createProjectPlan(snapshot)).toThrow()
    const resourceId = `plugin/${adapter.agentId}/demo`
    snapshot.input.resources = [{ resourceId }]
    snapshot.resources = [{ resourceId, kind: 'plugin', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: [...new TextEncoder().encode('{"spec":{"identifier":"demo@market"}}')] }] }]
    const plan = adapter.createProjectPlan(snapshot)
    expect(plan.writes[0].bytes).toEqual(bytes)
    expect(claude ? plan.writes[0].ownedKeys : plan.writes[0].pluginKeys).toEqual(['demo@market'])
    snapshot.lock = { schemaVersion: '1.0', projectId: 'p', agentId: adapter.agentId, updatedAt: '', resources: [], outputs: [{ path, ownedKeys: claude ? ['demo@market'] : [], pluginKeys: claude ? undefined : ['demo@market'] }] }
    expect(adapter.createProjectPlan(snapshot).writes[0].bytes).toEqual(bytes)
    snapshot.input.resources = []; snapshot.resources = []
    snapshot.input.pluginRemoval = { path, expectedHash: 'hash', identifiers: ['demo@market'], retainedIdentifiers: [] }
    const removed = adapter.createProjectPlan(snapshot).writes[0]
    expect(claude ? removed.ownedKeys : removed.pluginKeys).toEqual([])
    const result = new TextDecoder().decode(new Uint8Array(removed.bytes!))
    const doc = claude ? JSON.parse(result) : parse(result)
    expect(claude ? doc.enabledPlugins : doc.plugins).not.toHaveProperty('demo@market')
    expect(claude ? doc.extra : doc.mcp_servers.keep.command).toBe(claude ? 42 : 'keep')
  })
}
