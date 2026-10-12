import { expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { ConfigurationScope, ProjectSnapshot } from '../contracts/project-write'

for (const agent of ['claude', 'codex'] as const) for (const scope of ['project', 'user'] as ConfigurationScope[]) {
  it(`${agent} ${scope}: Copy 默认，Symlink 逐项选择、回显、保留冲突，链接只比较目标`, () => {
    const adapter = createAdapterRegistry().get(agent)!
    const path = `.${agent}/skills/demo`
    const target = '.ageneat/library/skills/demo'
    const instruction = agent === 'claude' ? '.claude/CLAUDE.md' : scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md'
    const config = agent === 'codex' ? '.codex/config.toml' : scope === 'user' ? '.claude.json' : '.mcp.json'
    const source: ProjectSnapshot = {
      input: { agentId: agent, path: '/work', resources: [{ resourceId: 'skill/demo' }] },
      projectId: 'id', lock: null, lockHash: null,
      files: [instruction, config, '.claude/settings.json'].map(path => ({ path, bytes: null, hash: null })),
      resources: [{ resourceId: 'skill/demo', kind: 'skill', files: [{ path: target, directory: true, bytes: null, hash: 'library-v1' }] }],
    }
    const file = { path, directory: true, bytes: null, hash: null as string | null, target: undefined as string | undefined }
    source.files.push(file)
    expect(adapter.createProjectPlan!(source, {}, scope).skills[0].mode).toBe('copy')
    source.input.skillModes = { 'skill/demo': 'symlink' }
    expect(adapter.createProjectPlan!(source, {}, scope).skills[0].mode).toBe('symlink')
    file.hash = 'local'
    expect(adapter.createProjectPlan!(source, { [`skill:${path}`]: 'keep' }, scope).skills[0].keepExisting).toBe(true)
    file.target = target
    source.lock = { schemaVersion: '1.0', projectId: 'id', agentId: agent, updatedAt: '', resources: source.input.resources,
      outputs: [{ path, mode: 'symlink', target, ownedKeys: [] }] }
    delete source.input.skillModes
    source.resources[0].files[0].hash = 'library-v2'
    expect(adapter.configurationModifiedResources!(source, scope)).toEqual([])
    expect(adapter.createProjectPlan!(source, {}, scope).skills[0].mode).toBe('symlink')
    source.input.skillModes = { 'skill/demo': 'copy' }
    expect(adapter.createProjectPlan!(source, {}, scope).skills[0].mode).toBe('copy')
    file.target = '.ageneat/library/skills/other'
    expect(adapter.configurationModifiedResources!(source, scope)).toContain('skill/demo')
    expect(adapter.createProjectPlan!(source, {}, scope).retainedPaths).toContain(path)
    delete file.target
    expect(adapter.configurationModifiedResources!(source, scope)).toContain('skill/demo')
  })
}
