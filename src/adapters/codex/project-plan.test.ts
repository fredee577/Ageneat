import { describe, expect, it } from 'vitest'
import { createProjectPlan } from './project-plan'
import type { ProjectFile, ProjectSnapshot } from '../../contracts/project-write'

const bytes = (text: string) => [...new TextEncoder().encode(text)]
const text = (data: number[] | null) => new TextDecoder().decode(new Uint8Array(data ?? []))
const file = (path: string, content: string | null = null): ProjectFile => ({ path, bytes: content === null ? null : bytes(content), hash: content === null ? null : `hash:${path}:${content}`, executable: false })
const directory = (path: string, hash: string | null = null): ProjectFile => ({ path, bytes: null, hash, executable: false, directory: true })
function snapshot(): ProjectSnapshot {
  return {
    input: { path: '/project', agentId: 'codex', resources: [] }, projectId: 'id', lock: null, lockHash: null,
    files: [file('AGENTS.md'), file('.codex/config.toml')], resources: [],
  }
}
function add(source: ProjectSnapshot, resourceId: string, kind: string, content: string, order?: number) {
  source.input.resources.push({ resourceId, order })
  source.resources.push({ resourceId, kind, files: [file(kind === 'instruction' ? 'content.md' : 'resource-meta.json', content)] })
}

describe('Codex project planning', () => {
  it('writes native Codex project targets and only tracks managed MCP keys', () => {
    const source = snapshot()
    add(source, 'instruction/context', 'instruction', '---\nresourceId: instruction/context\n---\nContext', 0)
    add(source, 'mcp/demo', 'mcp', '{"name":"demo","spec":{"connection":{"command":"tool","args":["serve"],"type":"stdio","env":{"TOKEN":"TOKEN"}}}}')
    add(source, 'plugin/codex/demo', 'plugin', '{"spec":{"identifier":"demo@local"}}')
    const plan = createProjectPlan(source)
    expect(text(plan.writes.find((write) => write.path === 'AGENTS.md')?.bytes ?? null)).toBe('Context\n')
    const config = plan.writes.find((write) => write.path === '.codex/config.toml')!
    expect(text(config.bytes)).toContain('[mcp_servers."demo"]')
    expect(text(config.bytes)).toContain('[mcp_servers."demo".env]')
    expect(text(config.bytes)).toContain('[plugins."demo@local"]')
    expect(text(config.bytes)).not.toContain('type =')
    expect(config.ownedKeys).toEqual(['demo'])
  })

  it('requires a chosen instruction action before replacing an unmanaged AGENTS.md', () => {
    const source = snapshot()
    source.files[0] = file('AGENTS.md', 'Existing instructions\n')
    add(source, 'instruction/context', 'instruction', 'Context', 0)
    expect(createProjectPlan(source).conflicts).toEqual([{ id: 'instruction:AGENTS.md', kind: 'instruction', path: 'AGENTS.md', resolutions: ['replace', 'append'] }])
    const appended = createProjectPlan(source, { 'instruction:AGENTS.md': 'append' })
    expect(text(appended.writes.find((write) => write.path === 'AGENTS.md')?.bytes ?? null)).toBe('Existing instructions\n\nContext\n')
    const replaced = createProjectPlan(source, { 'instruction:AGENTS.md': 'replace' })
    expect(text(replaced.writes.find((write) => write.path === 'AGENTS.md')?.bytes ?? null)).toBe('Context\n')
  })

  it('keeps append-only instructions when later selections remove them', () => {
    const source = snapshot()
    source.files[0] = file('AGENTS.md', 'Existing instructions\n\nContext\n')
    source.lock = {
      schemaVersion: '1.0', projectId: 'id', agentId: 'codex', updatedAt: '',
      resources: [{ resourceId: 'instruction/context', order: 0 }],
      outputs: [{ path: 'AGENTS.md', hash: source.files[0].hash!, executable: false, ownedKeys: ['__ageneat_append_only_instruction__'] }],
    }
    const plan = createProjectPlan(source)
    expect(text(plan.writes.find((write) => write.path === 'AGENTS.md')?.bytes ?? null)).toBe('Existing instructions\n\nContext\n')
    expect(plan.resources).toEqual([{ resourceId: 'instruction/context', order: 0 }])
  })

  it('requires MCP replacement for a same-name unmanaged definition and preserves unrelated TOML', () => {
    const source = snapshot()
    source.files[1] = file('.codex/config.toml', '# keep\n[mcp_servers.demo]\ncommand = "old"\n\n[mcp_servers.keep]\nurl = "https://example.test"\n')
    add(source, 'mcp/demo', 'mcp', '{"name":"demo","spec":{"connection":{"command":"new"}}}')
    expect(createProjectPlan(source).conflicts).toEqual([{ id: 'mcp:demo', kind: 'mcp', path: '.codex/config.toml: demo', resourceId: 'mcp/demo', resolutions: ['replace'] }])
    const plan = createProjectPlan(source, { 'mcp:demo': 'replace' })
    const content = text(plan.writes.find((write) => write.path === '.codex/config.toml')?.bytes ?? null)
    expect(content).toContain('command = "new"')
    expect(content).toContain('[mcp_servers.keep]')
  })

  it('uses the Codex native Skill directory and requires replacement for a changed directory', () => {
    const source = snapshot()
    source.files.push(directory('.codex/skills/demo', 'external'))
    source.input.resources.push({ resourceId: 'skill/demo' })
    source.resources.push({ resourceId: 'skill/demo', kind: 'skill', files: [directory('', 'library')] })
    const unresolved = createProjectPlan(source)
    expect(unresolved.skills).toEqual([{ resourceId: 'skill/demo', path: '.codex/skills/demo', replace: false }])
    expect(unresolved.conflicts).toEqual([{ id: 'skill:.codex/skills/demo', kind: 'skill', path: '.codex/skills/demo', resourceId: 'skill/demo', resolutions: ['replace'] }])
    expect(createProjectPlan(source, { 'skill:.codex/skills/demo': 'replace' }).skills[0].replace).toBe(true)
  })
})

it('用户级优先写入已有 override，保留 AGENTS.md；不存在时使用 AGENTS.md', () => {
  const source = snapshot()
  source.files = [file('.codex/AGENTS.md', 'keep'), file('.codex/AGENTS.override.md', ''), file('.codex/config.toml')]
  add(source, 'instruction/context', 'instruction', 'Context', 0)
  const pending = createProjectPlan(source, {}, 'user')
  expect(pending.conflicts?.[0].path).toBe('.codex/AGENTS.override.md')
  const plan = createProjectPlan(source, { 'instruction:.codex/AGENTS.override.md': 'replace' }, 'user')
  expect(plan.writes.map(write => write.path)).toEqual(['.codex/AGENTS.override.md'])
  source.files[1] = file('.codex/AGENTS.override.md')
  expect(createProjectPlan(source, {}, 'user').conflicts?.[0].path).toBe('.codex/AGENTS.md')
})

it('用户级 Plugin 能力可写入，禁写策略保留原配置', () => {
  const source = snapshot()
  source.files = [file('.codex/AGENTS.md'), file('.codex/AGENTS.override.md'), file('.codex/config.toml', '[plugins."demo@local"]\nenabled = false\n')]
  add(source, 'plugin/codex/demo', 'plugin', '{"spec":{"identifier":"demo@local"}}')
  expect(text(createProjectPlan(source, {}, 'user').writes[0].bytes)).toContain('enabled = true')
  expect(createProjectPlan(source, {}, 'user', ['plugin']).writes).toEqual([])
  source.files[2] = file('.codex/config.toml', '[plugins."demo@local"]\nenabled = true\n')
  expect(createProjectPlan(source, {}, 'user').writes).toHaveLength(1)
})
