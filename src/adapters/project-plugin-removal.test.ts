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
