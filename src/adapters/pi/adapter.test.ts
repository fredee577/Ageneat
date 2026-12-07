import { describe, expect, it } from 'vitest'
import { PiAdapter, packagePath } from './adapter'
import { setPackageEnabled, encode, document, projectPlugins } from './project-plugin'
import { createProjectPlan } from './project-plan'
import { instructionTypes } from './instruction-types'
import { loadInstructionFiles } from '../../application/project-library'
import { createAdapterRegistry } from '../../app/adapter-registry'
import { piRules } from '../agent-rules'
import type { ProjectFile, ProjectSnapshot } from '../../contracts/project-write'

const file = (path: string, value?: unknown): ProjectFile => ({ path, bytes: value === undefined ? null : typeof value === 'string' ? [...new TextEncoder().encode(value)] : encode(value), hash: value === undefined ? null : 'hash' })
const adapter = new PiAdapter()
function snapshot(scope: 'user' | 'project'): ProjectSnapshot {
  return { input: { path: '/project', agentId: 'piAgent', resources: [] }, projectId: 'id', lock: null, lockHash: null, files: (scope === 'user' ? piRules.userFiles : piRules.projectFiles).map(path => file(path)), resources: [] }
}
describe('Pi 配置契约', () => {
  it('主文件与系统文件有固定目标，项目不写 .pi/AGENTS.md', () => {
    expect(instructionTypes[0].targets.project.path).toBe('AGENTS.md')
    expect(instructionTypes.map(type => type.targets.user.path)).toEqual(['.pi/agent/AGENTS.md', '.pi/agent/SYSTEM.md', '.pi/agent/APPEND_SYSTEM.md'])
    expect(piRules.projectFiles).not.toContain('.pi/AGENTS.md')
    expect(piRules.userFiles).not.toContain('.pi/agent/auth.json')
    expect(adapter.apiConfiguration.supportedScopes).toEqual(['user'])
  })
  it('解析 npm 包版本和 scoped package，不把路径中的 @ 当版本', () => {
    expect(packagePath('npm:@scope/demo@1.2.3')).toBe('.pi/agent/npm/node_modules/@scope/demo')
    expect(packagePath('npm:demo@latest')).toBe('.pi/agent/npm/node_modules/demo')
    expect(packagePath('npm:../../outside')).toBeNull()
  })
  it('包停用完整保留原始过滤项，重复停用不会覆盖 usercustomsrestore', () => {
    const original = { source: 'npm:demo', extensions: ['+info.ts'], skills: [], custom: 'keep' }
    const disabled = setPackageEnabled(original, false)
    expect(disabled).toEqual({ ...original, extensions: [], prompts: [], themes: [], usercustomsrestore: { extensions: ['+info.ts'], skills: [] } })
    expect(setPackageEnabled(disabled, false)).toEqual(disabled)
    expect(setPackageEnabled(disabled, true)).toEqual(original)
    expect(original.extensions).toEqual(['+info.ts'])
  })
  it.each(['npm:demo', { source: 'npm:demo', custom: 'keep' }])('默认包停用不生成 usercustomsrestore：%j', original => {
    const disabled = setPackageEnabled(original, false) as Record<string, unknown>
    expect(disabled).not.toHaveProperty('usercustomsrestore')
    expect(disabled).toMatchObject({ extensions: [], skills: [], prompts: [], themes: [] })
    expect(setPackageEnabled(disabled, true)).toEqual(original)
  })
  it('缺省值不恢复为空数组；外部改动和文件包不会伪装成已禁用', () => {
    expect(setPackageEnabled(setPackageEnabled('npm:demo', false), true)).toEqual('npm:demo')
    expect(() => setPackageEnabled({ ...setPackageEnabled({ source: 'npm:demo', extensions: ['one.ts'] }, false) as object, skills: ['changed'] }, true)).toThrow()
    expect(() => setPackageEnabled({ source: './extension.ts' }, false)).toThrow()
    expect(() => setPackageEnabled({ source: 'npm:demo', autoload: false }, false)).toThrow()
  })
  it.each(['user', 'project'] as const)('%s 复用计划，写入正确的 Instruction、Skill 与 MCP', scope => {
    const source = snapshot(scope)
    source.input.resources = [{ resourceId: 'instruction/demo' }, { resourceId: 'skill/demo' }, { resourceId: 'mcp/demo' }]
    source.resources = [
      { resourceId: 'instruction/demo', kind: 'instruction', files: [file('content.md', 'Demo')] },
      { resourceId: 'skill/demo', kind: 'skill', files: [{ ...file('', 'skill'), directory: true }] },
      { resourceId: 'mcp/demo', kind: 'mcp', files: [file('resource-meta.json', { name: 'demo', spec: { connection: { command: 'demo', args: [] } } })] },
    ]
    const root = scope === 'user' ? piRules.skillRoot : piRules.projectSkillRoot
    source.files.push({ ...file(`${root}/demo`), directory: true })
    const plan = createProjectPlan(source, {}, scope)
    expect(plan.conflicts).toEqual([])
    expect(plan.skills[0].path).toBe(`${root}/demo`)
    expect(plan.writes.map(write => write.path)).toContain(scope === 'user' ? piRules.userInstructionPath : 'AGENTS.md')
    expect(plan.writes.map(write => write.path)).toContain(scope === 'user' ? piRules.userMcpPath : piRules.projectMcpPath)
    expect(plan.writes.some(write => /auth|models/.test(write.path))).toBe(false)
  })
  it('项目包添加保留外部字段和已禁用的包，清理仅删除纳管包', () => {
    const source = snapshot('project'), path = piRules.projectPluginConfigPath
    source.files[source.files.findIndex(item => item.path === path)] = file(path, { theme: 'dark', packages: ['npm:keep', setPackageEnabled('npm:demo', false)] })
    source.input.resources = [{ resourceId: 'plugin/piAgent/demo' }]
    source.resources = [{ resourceId: 'plugin/piAgent/demo', kind: 'plugin', files: [file('resource-meta.json', { spec: { identifier: 'npm:demo' } })] }]
    const plan = createProjectPlan(source)
    const write = plan.writes.find(write => write.path === path)!
    expect(document({ ...file(path), bytes: write.bytes })).toEqual(document(source.files.find(file => file.path === path)!))
    expect(write.ownedKeys).toEqual(['npm:demo'])
    const clear = adapter.createProjectClearWrites({ lockHash: 'lock', modifiedPaths: [], files: source.files, outputs: [{ path, ownedKeys: ['npm:demo'] }] })
    expect(document({ ...file(path), bytes: clear[0].bytes })).toEqual({ theme: 'dark', packages: ['npm:keep'] })
  })
  it('用户包开关草稿保留其余设置，使用现有交互', () => {
    const source = snapshot('user'), path = piRules.pluginConfigPath
    source.files[source.files.findIndex(item => item.path === path)] = file(path, { packages: ['npm:demo'], defaultModel: 'keep' })
    source.input.pluginState = { path, expectedHash: 'hash', changes: [{ identifier: 'npm:demo', enabled: false }] }
    const plan = createProjectPlan(source, {}, 'user')
    const config = document({ ...file(path), bytes: plan.writes.find(write => write.path === path)!.bytes })
    expect(config.defaultModel).toBe('keep')
    expect(projectPlugins([{ ...file(path), bytes: encode(config), hash: 'next' }])[0].enabled).toBe(false)
  })
  it('已有 override 作为实际主文件，避免写入被遮蔽的 AGENTS.md', async () => {
    const files = [file('AGENTS.override.md', 'override'), file('AGENTS.md', 'unused')]
    const result = await loadInstructionFiles('/project', 'piAgent', 'project', createAdapterRegistry(), async () => ({ ok: true, value: files }))
    expect(result.ok && result.value.map(file => file.path)).toEqual(['AGENTS.override.md'])
    const source = snapshot('project'); source.files.push(...files)
    source.input.instructionFiles = [{ path: 'AGENTS.override.md', expectedHash: 'hash', removed: false, blocks: [{ kind: 'existing', path: 'AGENTS.override.md', expectedHash: 'hash' }] }]
    expect(createProjectPlan(source).writes.some(write => write.path === 'AGENTS.override.md')).toBe(true)
  })
})

describe('Pi 路径与独立 Extension', () => {
  it('本地来源跨作用域保持用户目录定位，开关不改其他设置', () => {
    const source = file(piRules.pluginConfigPath, { extensions: ['learning/hello.ts', 'builtin:mcp'], packages: ['./learning/demo'], theme: 'keep' })
    const entries = projectPlugins([source])
    expect(entries.map(entry => entry.identifier)).toEqual(['~/.pi/agent/learning/demo', 'extension:~/.pi/agent/learning/hello.ts'])
    const disabled = adapter.toggleProjectPlugin(source, entries[1].identifier, false)
    expect(document(disabled)).toEqual({ extensions: ['-learning/hello.ts', 'builtin:mcp'], packages: ['./learning/demo'], theme: 'keep' })
    expect(document(adapter.toggleProjectPlugin(disabled, entries[1].identifier, true)).extensions).toEqual(['+learning/hello.ts', 'builtin:mcp'])
    const target = snapshot('project')
    target.input.resources = [{ resourceId: 'plugin/piAgent/hello' }]
    target.resources = [{ resourceId: 'plugin/piAgent/hello', kind: 'plugin', files: [file('resource-meta.json', { spec: { identifier: entries[1].identifier } })] }]
    const write = createProjectPlan(target).writes.find(write => write.path === piRules.projectPluginConfigPath)!
    expect(document({ ...file(write.path), bytes: write.bytes }).extensions).toEqual(['~/.pi/agent/learning/hello.ts'])
  })
  it('拒绝越界来源和损坏的恢复字段', () => {
    expect(packagePath('./../../other')).toBeNull()
    expect(packagePath('~/.pi/agent/../other')).toBeNull()
    expect(packagePath('git:github.com/org/demo@main')).toBe('.pi/agent/git/github.com/org/demo')
    const disabled = setPackageEnabled('npm:demo', false) as object
    expect(() => setPackageEnabled({ ...disabled, usercustomsrestore: { skills: 'invalid' } }, true)).toThrow()
  })
  it('读取会话标题与项目目录，拒绝与文件名不符的会话', () => {
    const id = 'a1b2c3d4-1234-4567-8901-123456789abc'
    const reference = { agentId: 'piAgent' as const, path: `.pi/agent/sessions/project/2026-12-05T10-00-00_${id}.jsonl` }
    const content = [ { type: 'session', id, cwd: '/project', timestamp: '2026-12-05T10:00:00Z' }, { type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'Hello' }] } }, { type: 'session_info', name: 'Demo' } ].map(value => JSON.stringify(value)).join('\n')
    const session = adapter.parseSession(reference, { content, checksum: 'hash' })
    expect(session.title).toBe('Demo')
    expect(session.userMessageCount).toBe(1)
    expect(adapter.sessionResumeCommand(session)).toEqual({ executable: 'pi', args: ['--session', id], cwd: '/project' })
    expect(() => adapter.parseSession(reference, { content: content.replace(id, 'wrong'), checksum: 'hash' })).toThrow()
  })
})

it('Plugin 显示简短名称，保留完整来源用于开关和写入', () => {
  const sources = ['../../../.pi/agent/learning/hello-pi-package', '/Users/demo/.pi/agent/learning/local-package/', 'npm:@scope/demo@1.2.3', 'git:github.com/org/repo.git@main']
  for (const path of [piRules.pluginConfigPath, piRules.projectPluginConfigPath]) {
    const plugins = projectPlugins([file(path, { packages: sources, extensions: ['learning/hello-pi.ts'] })])
    expect(plugins.map(plugin => plugin.name)).toEqual(['hello-pi-package', 'local-package', '@scope/demo', 'repo', 'hello-pi.ts'])
    expect(plugins.map(plugin => plugin.resourceType)).toEqual(['package', 'package', 'package', 'package', 'extension'])
    expect(plugins[0].identifier).toBe(path === piRules.pluginConfigPath ? `~/.pi/agent/${sources[0]}` : sources[0])
    expect(plugins[2].identifier).toBe('npm:@scope/demo@1.2.3')
  }
})
