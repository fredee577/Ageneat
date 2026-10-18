import { expect, it } from 'vitest'
import { parse } from 'smol-toml'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { ProjectSnapshot } from '../contracts/project-write'
const encode = (text: string) => [...new TextEncoder().encode(text)]
for (const agent of ['claude', 'codex'] as const) {
  const adapter = createAdapterRegistry().get(agent)!
  const path = adapter.pluginConfigurationPath!
  const original = agent === 'claude' ? '{"enabledPlugins":{"one@market":false,"two@market":true},"other":42}' : 'model="keep"\n[plugins."one@market"]\nenabled=false\nextra=42\n[plugins."two@market"]\nenabled=true\n[mcp_servers.keep]\ncommand="keep"\n'
  function snapshot(): ProjectSnapshot { return { input: { agentId: agent, path: '/home', resources: [], pluginState: { path, expectedHash: 'base', changes: [{ identifier: 'one@market', enabled: true }, { identifier: 'two@market', enabled: false }] } }, files: [{ path, hash: 'base', bytes: encode(original) }, { path: agent === 'claude' ? '.claude/CLAUDE.md' : '.codex/AGENTS.md', hash: null, bytes: null }, ...(agent === 'claude' ? [{ path: '.claude.json', hash: null, bytes: null }] : [])], resources: [], lock: null, lockHash: null, projectId: agent } }
  it(`${agent} 批量开关只产生一份配置写入且不登记 Plugin 归属`, () => {
    const plan = adapter.createProjectPlan!(snapshot(), {}, 'user')
    expect(plan.writes).toHaveLength(1)
    expect(plan.resources).toEqual([])
    expect(plan.writes[0]).toMatchObject({ path, trackHash: false, ownedKeys: [] })
    const text = new TextDecoder().decode(new Uint8Array(plan.writes[0].bytes!))
    const value = agent === 'claude' ? JSON.parse(text) : parse(text)
    expect(value).toEqual(agent === 'claude' ? { enabledPlugins: { 'one@market': true, 'two@market': false }, other: 42 } : { model: 'keep', plugins: { 'one@market': { enabled: true, extra: 42 }, 'two@market': { enabled: false } }, mcp_servers: { keep: { command: 'keep' } } })
  })
  it(`${agent} 拒绝过期基准及缺失条目，不补建配置`, () => {
    const source = snapshot()
    source.input.pluginState!.expectedHash = 'stale'
    expect(() => adapter.createProjectPlan!(source, {}, 'user')).toThrow()
    source.input.pluginState!.expectedHash = 'base'
    source.input.pluginState!.changes[0].identifier = 'missing@market'
    expect(() => adapter.createProjectPlan!(source, {}, 'user')).toThrow()
  })
}

it('Codex 批量 Plugin 状态与 MCP 更新合并为同一次写入', () => {
  const adapter = createAdapterRegistry().get('codex')!
  const path = '.codex/config.toml'
  const source: ProjectSnapshot = {
    input: { agentId: 'codex', path: '/home', resources: [{ resourceId: 'mcp/demo' }], pluginState: { path, expectedHash: 'base', changes: [{ identifier: 'one@market', enabled: true }] } },
    files: [{ path, hash: 'base', bytes: encode('model="keep"\n[plugins."one@market"]\nenabled=false\n[mcp_servers.external]\ncommand="keep"\n') }],
    resources: [{ resourceId: 'mcp/demo', kind: 'mcp', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: encode(JSON.stringify({ name: 'demo', spec: { connection: { command: 'demo' } } })) }] }],
    lock: null, lockHash: null, projectId: 'codex',
  }
  const plan = adapter.createProjectPlan!(source, {}, 'user')
  expect(plan.writes).toHaveLength(1)
  const value = parse(new TextDecoder().decode(new Uint8Array(plan.writes[0].bytes!)))
  expect(value).toEqual({ model: 'keep', plugins: { 'one@market': { enabled: true } }, mcp_servers: { external: { command: 'keep' }, demo: { command: 'demo' } } })
  expect(plan.resources).toEqual([{ resourceId: 'mcp/demo' }])
  expect(plan.writes[0].pluginKeys ?? []).toEqual([])
  expect(plan.writes[0].entries?.map(entry => entry.resourceId)).toEqual(['mcp/demo'])
})
