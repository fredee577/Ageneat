import { expect, it } from 'vitest'
import { createProjectPlan as claudePlan, configurationModifiedResources as claudeModified } from './claude/project-plan'
import { createProjectPlan as codexPlan, configurationModifiedResources as codexModified } from './codex/project-plan'
import type { ProjectSnapshot, ConfigurationScope } from '../contracts/project-write'

const bytes = (text: string) => [...new TextEncoder().encode(text)]
for (const agent of ['claude', 'codex'] as const) for (const scope of ['user', 'project'] as ConfigurationScope[]) {
  it(`${agent} ${scope}: Plugin 无哈希、无 Modified，并保留外部字段`, () => {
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
    if (agent === 'claude') expect(JSON.parse(text).other).toBe(true)
    else expect(text).toContain('model = "external"')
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

for (const agent of ['claude', 'codex'] as const) for (const scope of ['user', 'project'] as ConfigurationScope[]) {
  it(`${agent} ${scope}: 同标识 Plugin 按 scope 保留或启用，不产生冲突并保留其他配置`, () => {
    const path = agent === 'claude' ? '.claude/settings.json' : '.codex/config.toml'
    const snapshot: ProjectSnapshot = {
      input: { path: '/project', agentId: agent, resources: [{ resourceId: 'plugin/demo' }] }, projectId: 'id', lockHash: null, lock: null,
      files: [{ path, hash: 'current', bytes: bytes(agent === 'claude'
        ? '{"enabledPlugins":{"demo@local":false,"demo@other":false},"other":true}'
        : 'model = "external"\n[plugins."demo@local"]\nenabled = false\ncustom = "preserve"\n[plugins."demo@other"]\nenabled = false\n') }],
      resources: [{ resourceId: 'plugin/demo', kind: 'plugin', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: bytes('{"spec":{"identifier":"demo@local"}}') }] }],
    }
    if (scope === 'user') snapshot.input.pluginState = { path, expectedHash: 'current', changes: [{ identifier: 'demo@local', enabled: true }] }
    const plan = (agent === 'claude' ? claudePlan : codexPlan)(snapshot, {}, scope)
    expect(plan.conflicts).toEqual([])
    const output = new TextDecoder().decode(new Uint8Array(plan.writes.find(write => write.path === path)!.bytes!))
    if (agent === 'claude') {
      expect(JSON.parse(output)).toEqual({ enabledPlugins: { 'demo@local': scope === 'user', 'demo@other': false }, other: true })
    } else {
      expect(output).toContain('[plugins."demo@local"]\nenabled = ' + (scope === 'user') + '\ncustom = "preserve"')
      expect(output).toContain('[plugins."demo@other"]\nenabled = false')
      expect(output).toContain('model = "external"')
    }
  })
}

for (const agent of ['claude', 'codex'] as const) {
  it(`${agent}: 项目新增默认启用、再次保存保留关闭、移除删除条目并保留其他插件`, () => {
    const path = agent === 'claude' ? '.claude/settings.json' : '.codex/config.toml'
    const planFor = agent === 'claude' ? claudePlan : codexPlan
    const source: ProjectSnapshot = {
      input: { path: '/project', agentId: agent, resources: [{ resourceId: 'plugin/demo' }] }, projectId: 'id', lockHash: null, lock: null,
      files: [{ path, hash: 'current', bytes: bytes(agent === 'claude' ? '{"enabledPlugins":{"external":false}}' : '[plugins.external]\nenabled = false\n') }],
      resources: [{ resourceId: 'plugin/demo', kind: 'plugin', files: [{ path: 'resource-meta.json', hash: 'meta', bytes: bytes('{"spec":{"identifier":"demo@local"}}') }] }],
    }
    const plan = planFor(source)
    const write = plan.writes.find(item => item.path === path)!
    expect(new TextDecoder().decode(new Uint8Array(write.bytes!))).toContain('true')
    source.lock = { schemaVersion: '1.0', projectId: 'id', agentId: agent, updatedAt: '', resources: source.input.resources, outputs: [{ path, ownedKeys: write.ownedKeys, pluginKeys: write.pluginKeys }] }
    source.files = [{ path, hash: 'next', bytes: bytes(new TextDecoder().decode(new Uint8Array(write.bytes!)).replace('true', 'false')) }]
    expect(new TextDecoder().decode(new Uint8Array(planFor(source).writes.find(item => item.path === path)!.bytes!))).not.toContain('true')
    source.resources = []
    source.input.resources = []
    const removed = new TextDecoder().decode(new Uint8Array(planFor(source).writes.find(item => item.path === path)!.bytes!))
    expect(removed).not.toContain('demo@local')
    expect(removed).toContain('external')
  })
}
