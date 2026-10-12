import { expect, it } from 'vitest'
import { createProjectPlan as claudePlan, configurationModifiedResources as claudeModified } from './claude/project-plan'
import { createProjectPlan as codexPlan, configurationModifiedResources as codexModified } from './codex/project-plan'
import type { ProjectSnapshot, ConfigurationScope } from '../contracts/project-write'

const bytes = (text: string) => [...new TextEncoder().encode(text)]
for (const agent of ['claude', 'codex'] as const) for (const scope of ['user', 'project'] as ConfigurationScope[]) {
  it(`${agent} ${scope}: Plugin 无哈希、无 Modified，仍可更新开关并保留外部字段`, () => {
    const path = agent === 'claude' ? '.claude/settings.json' : '.codex/config.toml'
    const source: ProjectSnapshot = {
      input: { path: '/project', agentId: agent, resources: [{ resourceId: 'plugin/demo' }] }, projectId: 'id', lockHash: 'lock',
      lock: { schemaVersion: '1.0', projectId: 'id', agentId: agent, updatedAt: '', resources: [{ resourceId: 'plugin/demo' }], outputs: [{ path, ownedKeys: agent === 'claude' ? ['demo@local'] : [] }] },
      files: [{ path, hash: 'externally-changed', bytes: bytes(agent === 'claude' ? '{"enabledPlugins":{"demo@local":false},"other":true}' : 'model = "external"\n[plugins."demo@local"]\nenabled = false\n') }],
      resources: [{ resourceId: 'plugin/demo', kind: 'plugin', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: bytes('{"spec":{"identifier":"demo@local"}}') }] }],
    }
    const plan = (agent === 'claude' ? claudePlan : codexPlan)(source, {}, scope)
    expect(plan.conflicts).toEqual([])
    expect(plan.writes[0].trackHash).toBe(false)
    const text = new TextDecoder().decode(new Uint8Array(plan.writes[0].bytes!))
    expect(text).toContain(agent === 'claude' ? '"other": true' : 'model = "external"')
    expect((agent === 'claude' ? claudeModified : codexModified)(source, scope)).toEqual([])
    source.lock!.outputs[0].hash = 'old-shared-file-hash'
    expect((agent === 'claude' ? claudeModified : codexModified)(source, scope)).toEqual([])
  })
}

it('Codex Plugin 与 MCP 共用配置时，Modified 仅针对变化的 MCP 条目', () => {
  const path = '.codex/config.toml'
  const snapshot: ProjectSnapshot = {
    input: { path: '/project', agentId: 'codex', resources: [] }, projectId: 'id', lockHash: 'lock', resources: [],
    lock: { schemaVersion: '1.0', projectId: 'id', agentId: 'codex', updatedAt: '', resources: [{ resourceId: 'plugin/demo' }, { resourceId: 'mcp/demo' }], outputs: [{ path, hash: 'old', ownedKeys: ['demo'], entries: [{ resourceId: 'mcp/demo', keyPath: ['mcp_servers', 'demo'], value: { command: 'old' } }] }] },
    files: [{ path, hash: 'new', bytes: bytes('[mcp_servers.demo]\ncommand = "new"\n[plugins.demo]\nenabled = false\n') }],
  }
  expect(codexModified(snapshot, 'user')).toEqual(['mcp/demo'])
})
