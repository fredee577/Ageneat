import { expect, it } from 'vitest'
import { configurationResourceDrafts, nativeResourcePresentation, nextNativeResourceAction } from './configuration-resources'
import { createAdapterRegistry } from '../app/adapter-registry'
import { SharedSkillAdapter } from '../adapters/shared-skill-source/adapter'
import type { ProjectResourceInspection, ExistingProjectResource } from '../contracts/project-existing'
import type { ConfigurationScope, ProjectSnapshot } from '../contracts/project-write'

const registry = createAdapterRegistry()
const scopes = [
  { agent: 'claude', scope: 'project', root: '.claude/skills' },
  { agent: 'claude', scope: 'user', root: '.claude/skills' },
  { agent: 'codex', scope: 'project', root: '.codex/skills' },
  { agent: 'codex', scope: 'user', root: '.codex/skills' },
  { agent: 'agentsSharedSkills', scope: 'user', root: '.agents/skills' },
] as const
it.each(scopes)('$agent / $scope 使用同一发现、纳管、链接和删除规则', ({ agent, scope, root }) => {
  const inspection: ProjectResourceInspection = { lock: null, files: [], resources: [], libraryLinkedSkills: [`${root}/linked`] }
  for (const [name, contentHash, libraryHash, target] of [['new', 'new', null, null], ['same', 'same', 'same', null], ['changed', 'changed', 'baseline', null], ['linked', 'same', 'same', 'library/linked']]) {
    inspection.files.push({ path: `${root}/${name}`, hash: 'node', contentHash: contentHash!, bytes: null, directory: true, ...(target ? { target } : {}) })
    if (libraryHash) inspection.resources.push({ resourceId: `skill/${name}`, kind: 'skill', files: [{ path: `library/${name}`, hash: libraryHash, bytes: null, directory: true }] })
  }
  const rows = agent === 'agentsSharedSkills' ? new SharedSkillAdapter().rules.inspect(inspection) : registry.get(agent)!.existingProjectResources!(inspection, scope)
  expect(rows.map(row => row.status)).toEqual(['notInLibrary', 'existing', 'modified', 'existing'])
  const draft = configurationResourceDrafts(rows)
  expect(draft.adopted.map(row => row.name)).toEqual(['new', 'same', 'linked'])
  expect(nativeResourcePresentation(rows[3])).toEqual({ mode: 'symlink', modeDisabled: true, linkOnApply: false })
  expect(nextNativeResourceAction(rows[2], true)).toBe('library')
  const replaced = configurationResourceDrafts(rows, { 'skill/changed': 'library', 'skill/new': 'remove' })
  expect(replaced.adopted.map(row => row.name)).toEqual(['same', 'changed', 'linked'])
  expect(replaced.input[0]).not.toHaveProperty('managed')
  expect(nextNativeResourceAction(replaced.native[0])).toBe('retain')
})

it.each(['claude', 'codex'] as const)('%s 的用户与项目 MCP 发现和移除一致，保留作用域路径', agent => {
  for (const scope of ['user', 'project'] as ConfigurationScope[]) {
    const path = agent === 'codex' ? '.codex/config.toml' : scope === 'user' ? '.claude.json' : '.mcp.json'
    const text = agent === 'codex' ? 'model="keep"\n[mcp_servers.demo]\ncommand="demo"\n[plugins.test]\nenabled=true\n' : '{"other":42,"mcpServers":{"demo":{"command":"demo"}}}'
    const file = { path, hash: 'config', bytes: [...new TextEncoder().encode(text)] }
    const adapter = registry.get(agent)!
    const rows = adapter.existingProjectResources!({ files: [file], resources: [], lock: null }, scope)
    expect(rows[0]).toMatchObject({ name: 'demo', status: 'notInLibrary', path })
    const snapshot: ProjectSnapshot = { projectId: 'id', lock: null, lockHash: null, resources: [], input: { path: '/root', agentId: agent, resources: [], existingResources: configurationResourceDrafts(rows, { 'mcp/demo': 'remove' }).input }, files: [file, ...[agent === 'claude' ? '.claude/CLAUDE.md' : scope === 'user' ? '.codex/AGENTS.md' : 'AGENTS.md', ...(agent === 'claude' ? ['.claude/settings.json'] : [])].map(path => ({ path, hash: null, bytes: null }))] }
    const plan = adapter.createProjectPlan!(snapshot, {}, scope)
    const output = new TextDecoder().decode(new Uint8Array(plan.writes.find(write => write.path === path)!.bytes!))
    expect(output).not.toContain('command')
    expect(output).toContain(agent === 'claude' ? '42' : 'keep')
    expect(plan.resources).toEqual([])
  }
})

it('已纳管资源不进入原生草稿，删除行禁用写入方式且不提示重新链接', () => {
  const row: ExistingProjectResource = { kind: 'skill', resourceId: 'skill/demo', name: 'demo', path: 'skills/demo', expectedHash: 'hash', status: 'existing', action: 'remove', managed: true, symlink: true }
  expect(configurationResourceDrafts([row]).input).toEqual([])
  expect(nativeResourcePresentation(row)).toMatchObject({ modeDisabled: true, linkOnApply: false })
})
