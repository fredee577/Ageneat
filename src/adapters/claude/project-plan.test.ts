import { describe, expect, it } from 'vitest'
import { createProjectPlan } from './project-plan'
import type { ProjectSnapshot, ProjectFile } from '../../contracts/project-write'

const bytes = (text: string) => [...new TextEncoder().encode(text)]
const file = (path: string, content: string | null = null): ProjectFile => ({ path, bytes: content === null ? null : bytes(content), hash: content === null ? null : 'hash', })
const directory = (path: string, hash: string | null = null): ProjectFile => ({ path, bytes: null, hash, directory: true })
function snapshot(): ProjectSnapshot {
  return { input: { path: '/project', agentId: 'claude', resources: [{ resourceId: 'instruction/context', order: 0 }] }, projectId: 'id', files: ['.claude/CLAUDE.md', '.claude/settings.json', '.mcp.json'].map((p) => file(p)), resources: [{ resourceId: 'instruction/context', kind: 'instruction', files: [file('content.md', '---\nresourceId: instruction/context\ntype: instruction\n---\nContext')] }], lock: null, lockHash: null }
}
const text = (data: number[] | null) => new TextDecoder().decode(new Uint8Array(data!))
describe('Claude project planning', () => {
  it('renders ordered instruction bodies without Library metadata', () => {
    const source = snapshot()
    source.input.resources.push({ resourceId: 'instruction/first', order: 1 })
    source.resources.unshift({ resourceId: 'instruction/first', kind: 'instruction', files: [file('content.md', 'Second')] })
    expect(text(createProjectPlan(source).writes[0].bytes)).toBe('Context\n\nSecond\n')
  })
  it('merges MCP and Plugin entries while retaining unrelated fields', () => {
    const source = snapshot()
    source.files[1] = file('.claude/settings.json', '{"permissions":{"allow":["Read"]},"enabledPlugins":{"keep@market":true}}')
    source.files[2] = file('.mcp.json', '{"mcpServers":{"keep":{"command":"keep"}},"other":1}')
    source.resources.push({ resourceId: 'plugin/claude/example', kind: 'plugin', files: [file('resource-meta.json', '{"spec":{"identifier":"example@market"}}')] }, { resourceId: 'mcp/local', kind: 'mcp', files: [file('resource-meta.json', '{"spec":{"connection":{"command":"tool","args":["serve"]}}}')] })
    const plan = createProjectPlan(source)
    expect(JSON.parse(text(plan.writes.find((w) => w.path === '.claude/settings.json')!.bytes))).toEqual({ permissions: { allow: ['Read'] }, enabledPlugins: { 'keep@market': true, 'example@market': true } })
    expect(JSON.parse(text(plan.writes.find((w) => w.path === '.mcp.json')!.bytes))).toEqual({ mcpServers: { keep: { command: 'keep' }, local: { command: 'tool', args: ['serve'] } }, other: 1 })
  })
  it('项目同标识 Plugin 保留开关状态，格式错误仍阻断', () => {
    const source = snapshot(); source.files[0] = file('.claude/CLAUDE.md', 'User instructions')
    expect(createProjectPlan(source).conflicts).toEqual([])
    source.files[0] = file('.claude/CLAUDE.md')
    source.resources.push({ resourceId: 'plugin/claude/example', kind: 'plugin', files: [file('resource-meta.json', '{"spec":{"identifier":"example@market"}}')] })
    source.files[1] = file('.claude/settings.json', '{"enabledPlugins":{"example@market":false}}')
    const plan = createProjectPlan(source)
    expect(plan.conflicts).toEqual([])
    expect(JSON.parse(text(plan.writes.find(write => write.path === '.claude/settings.json')!.bytes)).enabledPlugins['example@market']).toBe(false)
    source.files[1] = file('.claude/settings.json', '{broken')
    expect(() => createProjectPlan(source)).toThrow()
  })
  it('plans Skill directories without moving their contents into the renderer', () => {
    const source = snapshot()
    source.files.push(directory('.claude/skills/example'))
    source.resources.push({ resourceId: 'skill/example', kind: 'skill', files: [directory('', 'source-hash')] })
    const plan = createProjectPlan(source)
    expect(plan.writes.some((write) => write.path.includes('.claude/skills/example'))).toBe(false)
    expect(plan.skills).toEqual([{ resourceId: 'skill/example', path: '.claude/skills/example', replace: true, mode: 'copy' }])
  })
  it('requires confirmation before replacing unmanaged or modified Skill directories', () => {
    const source = snapshot()
    source.files.push(directory('.claude/skills/example', 'external-hash'))
    source.resources.push({ resourceId: 'skill/example', kind: 'skill', files: [directory('', 'source-hash')] })
    expect(createProjectPlan(source).conflicts?.[0]).toMatchObject({ path: '.claude/skills/example', resolutions: ['keep', 'replace'] })
    source.lock = { schemaVersion: '1.0', projectId: 'id', agentId: 'claude', updatedAt: '', resources: [{ resourceId: 'skill/example' }], outputs: [{ path: '.claude/skills/example', hash: 'managed-hash', ownedKeys: [] }] }
    expect(createProjectPlan(source).retainedPaths).toContain('.claude/skills/example')
    expect(createProjectPlan(source).skills).toEqual([])
  })
  it('plans removal of deselected managed Skill directories', () => {
    const source = snapshot()
    source.files.push(directory('.claude/skills/old', 'managed-hash'))
    source.lock = { schemaVersion: '1.0', projectId: 'id', agentId: 'claude', updatedAt: '', resources: [{ resourceId: 'skill/old' }], outputs: [{ path: '.claude/skills/old', hash: 'managed-hash', ownedKeys: [] }] }
    expect(createProjectPlan(source).skills).toEqual([{ resourceId: null, path: '.claude/skills/old', replace: true }])
  })
})

it('用户级 MCP 写入 .claude.json，保留其他字段，Plugin 资源引用不影响原生状态，Skill 沿用原操作', () => {
  const source = snapshot()
  source.files[2] = file('.claude.json', '{"projects":{"/work":{}},"mcpServers":{"keep":{"command":"keep"}}}')
  source.files.push(directory('.claude/skills/demo'))
  source.resources.push(
    { resourceId: 'mcp/demo', kind: 'mcp', files: [file('resource-meta.json', '{"name":"demo","spec":{"connection":{"command":"tool"}}}')] },
    { resourceId: 'plugin/claude/demo', kind: 'plugin', files: [file('resource-meta.json', '{"spec":{"identifier":"demo@local"}}')] },
    { resourceId: 'skill/demo', kind: 'skill', files: [directory('', 'library')] },
  )
  const plan = createProjectPlan(source, {}, 'user')
  expect(plan.writes.some(write => write.path === '.mcp.json')).toBe(false)
  expect(JSON.parse(text(plan.writes.find(write => write.path === '.claude.json')!.bytes))).toEqual({ projects: { '/work': {} }, mcpServers: { keep: { command: 'keep' }, demo: { command: 'tool' } } })
  expect(plan.writes.some(write => write.path === '.claude/settings.json')).toBe(false)
  expect(plan.resources.some(item => item.resourceId.startsWith('plugin/'))).toBe(false)
  expect(plan.skills[0].path).toBe('.claude/skills/demo')
})
