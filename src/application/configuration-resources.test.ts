import { expect, it } from 'vitest'
import { configurationEditRows, configurationResourceDrafts, nativeResourcePresentation, nextNativeResourceAction } from './configuration-resources'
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
    inspection.files.push({ path: `${root}/${name}`, hash: 'node', contentHash: contentHash!, bytes: null, directory: true, ...(target ? { target, directTarget: target } : {}) })
    if (libraryHash) inspection.resources.push({ resourceId: `skill/${name}`, kind: 'skill', files: [{ path: `library/${name}`, hash: libraryHash, bytes: null, directory: true }] })
  }
  const rows = agent === 'agentsSharedSkills' ? new SharedSkillAdapter().rules.inspect(inspection) : registry.get(agent)!.existingProjectResources!(inspection, scope)
  expect(rows.map(row => row.status)).toEqual(['notInLibrary', 'existing', 'modified', 'existing'])
  const draft = configurationResourceDrafts(rows)
  expect(draft.adopted.map(row => row.name)).toEqual(['new', 'same', 'linked'])
  expect(nativeResourcePresentation(rows[3])).toEqual({ mode: 'symlink', modeDisabled: false, linkOnApply: false })
  expect(nativeResourcePresentation(rows[3], 'copy')).toEqual({ mode: 'copy', modeDisabled: false, linkOnApply: false })
  expect(nativeResourcePresentation({ ...rows[3], status: 'notInLibrary' }, 'copy').mode).toBe('symlink')
  expect(nativeResourcePresentation({ ...rows[3], status: 'modified' }, 'copy').modeDisabled).toBe(true)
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

it('Edit 共用未纳管优先及选择顺序，保留移除位置且避免重复', () => {
  const native = ['z-native', 'a-native'].map(name => ({ kind: 'skill' as const, resourceId: `skill/${name}`, name, path: name, expectedHash: 'hash', action: 'retain' as const, status: 'existing' as const, managed: false, symlink: false }))
  const selected = ['z-locked', 'a-locked', 'z-native', 'z-new', 'a-new'].map(name => ({ id: `skill/${name}` }))
  const ids = (rows: ReturnType<typeof configurationEditRows>) => rows.map(row => row.native?.resourceId ?? row.selected?.id)
  const expected = ['z-native', 'a-native', 'z-locked', 'a-locked', 'z-new', 'a-new'].map(name => `skill/${name}`)
  expect(ids(configurationEditRows(native, selected))).toEqual(expected)
  expect(ids(configurationEditRows([{ ...native[0], action: 'remove' }, native[1]], selected))).toEqual(expected)
  expect(ids(configurationEditRows(native, [...selected, selected[0]]))).toEqual(expected)
  expect(ids(configurationEditRows(native, selected.filter(row => row.id !== 'skill/z-new')))).toEqual(expected.filter(id => id !== 'skill/z-new'))
})

it('已纳管资源的链接展示使用当前检查结果，不使用 Lock 中旧目标', async () => {
  const { configurationLockSelection } = await import('./configuration-resources')
  const resource = { id: 'skill/demo', kind: 'skill' as const, name: 'demo', description: '', path: '/library/demo', tags: [], estimatedTokens: 0 }
  const lock = { schemaVersion: '1.0', projectId: 'test', agentId: 'claude' as const, updatedAt: '', resources: [{ resourceId: resource.id }], outputs: [{ path: '.claude/skills/demo', mode: 'symlink' as const, target: '/old/target', ownedKeys: [] }] }
  const file = { path: '.claude/skills/demo', hash: 'hash', bytes: null, directory: true, target: '.ageneat/library/skills/demo', directTarget: '/shared/demo' }
  const result = configurationLockSelection([resource], lock, new Set(), [file])
  expect(result.ok && result.value.selection[0].previewTarget).toBe(file.directTarget)
  const copy = configurationLockSelection([resource], lock, new Set(), [{ ...file, target: undefined, directTarget: undefined }])
  expect(copy.ok && copy.value.selection[0].previewTarget).toBeUndefined()
  expect(lock.outputs[0].target).toBe('/old/target')
})

it('间接指向 Library 的原生资源仍提示直接改指，纳管关系保持不变', () => {
  const row: ExistingProjectResource = { kind: 'skill', resourceId: 'skill/demo', name: 'demo', path: 'skills/demo', expectedHash: 'hash', status: 'existing', action: 'retain', managed: false, symlink: true, linkedToLibrary: true, directlyLinkedToLibrary: false, target: '/shared/demo' }
  expect(nativeResourcePresentation(row).linkOnApply).toBe(true)
  expect(nativeResourcePresentation({ ...row, directlyLinkedToLibrary: true }).linkOnApply).toBe(false)
})
