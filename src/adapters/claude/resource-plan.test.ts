import { describe, expect, it } from 'vitest'
import fixture from '../../../test/fixtures/resource-plan.json'
import { createResourceWrites, resolveResourceSources, resourceSourceReferences } from './resource-plan'
import { planInstructionSources } from './instruction-plan'
import type { ResourcePreparationIntent, NativePrepareResourceOrganizeResult } from '../../contracts/resource-organize'
import type { SourceSnapshot } from '../../contracts/source-snapshot'

const intent = fixture.intent as ResourcePreparationIntent
const snapshots = fixture.snapshots as SourceSnapshot[]

describe('Claude 原生修改计划', () => {
  it('与 Rust 共用契约样本，保留无关配置且不修改输入', () => {
    const before = JSON.stringify(snapshots)
    const resolved = resolveResourceSources(intent, snapshots)
    expect(resolved).toEqual(fixture.resolved)
    const prepared: NativePrepareResourceOrganizeResult = {
      plugins: [], conflicts: [],
      mcps: resolved.mcps.map((item) => ({ ...item, checksum: 'definition-hash', libraryStatus: 'new', resourceId: 'mcp/github', transport: 'stdio' })),
    }
    expect(createResourceWrites(prepared)).toEqual(fixture.nativeWrites)
    expect(JSON.stringify(snapshots)).toBe(before)
    expect(createResourceWrites(prepared)).toEqual(createResourceWrites(prepared))
    expect(resourceSourceReferences(intent)).toEqual([{ agentId: 'claude', path: '.claude.json' }])
  })

  it('在 Adapter 中解释无 manifest Plugin 和用户级启用字段', () => {
    const plugin: SourceSnapshot = { agentId: 'claude', path: '.claude/plugins/cache/example', checksum: 'package-hash', content: null, textFiles: {}, files: [{ path: 'skills/example/SKILL.md', sizeBytes: 21 }] }
    const settings: SourceSnapshot = { ...snapshots[1], content: JSON.stringify({ enabledPlugins: { 'example@market': false, keep: true }, env: { ANTHROPIC_AUTH_TOKEN: 'fixture-secret', ANTHROPIC_BASE_URL: 'https://example.test' }, unrelated: 1 }) }
    const resolved = resolveResourceSources({ mcps: [], plugins: [{ agentId: 'claude', name: 'example', identifier: 'example@market', originalPath: plugin.path, settingsPath: settings.path }] }, [plugin, settings])
    expect(resolved.plugins[0]).toMatchObject({ manifest: null, nativeEnabled: false, libraryResourceId: 'plugin/claude/example', catalog: { skills: [{ path: 'skills/example/SKILL.md', sizeBytes: 21, estimatedTokens: 6 }] } })
    const prepared: NativePrepareResourceOrganizeResult = { mcps: [], conflicts: [], plugins: [{ ...resolved.plugins[0], checksum: 'hash', libraryStatus: 'new', libraryAction: 'register', resourceId: 'plugin/claude/example', userEnabled: false }] }
    expect(JSON.parse(createResourceWrites(prepared)[0].content)).toEqual({ enabledPlugins: { 'example@market': false, keep: true }, env: { ANTHROPIC_AUTH_TOKEN: 'fixture-secret', ANTHROPIC_BASE_URL: 'https://example.test' }, unrelated: 1 })
    prepared.plugins[0].libraryAction = 'update'
    expect(createResourceWrites(prepared)).toEqual([])
  })

  it('拒绝缺少快照、无效 MCP 定义和无组件 Plugin', () => {
    expect(() => resolveResourceSources(intent, [])).toThrow()
    const pluginIntent: ResourcePreparationIntent = { mcps: [], plugins: [{ agentId: 'claude', name: 'empty', identifier: 'empty@market', originalPath: '.claude/plugins/empty', settingsPath: '.claude/settings.json' }] }
    const empty: SourceSnapshot = { agentId: 'claude', path: '.claude/plugins/empty', checksum: 'hash', content: null, files: [], textFiles: {} }
    expect(() => resolveResourceSources(pluginIntent, [empty, snapshots[1]])).toThrow('empty plugin')
    const unreadable = { ...empty, files: [{ path: '.claude-plugin/plugin.json', sizeBytes: 10 }, { path: 'skills/example/SKILL.md', sizeBytes: 20 }] }
    expect(() => resolveResourceSources(pluginIntent, [unreadable, snapshots[1]])).toThrow('unreadable plugin manifest')
    expect(() => resolveResourceSources(intent, [{ ...snapshots[0], content: '{"mcpServers":{"github":{}}}' }])).toThrow()
  })

  it('同名 Instruction 在 Adapter 中消歧，引用文件不进入清理范围', () => {
    expect(planInstructionSources([
      { originalPath: '.claude/rules/frontend/style.md', sourceType: 'rule' },
      { originalPath: '.claude/rules/backend/style.md', sourceType: 'rule' },
      { originalPath: '.claude/additional.md', sourceType: 'included' },
    ])).toMatchObject([
      { moduleFileName: 'claude-rule-frontend-style.md', removeSource: true },
      { moduleFileName: 'claude-rule-backend-style.md', removeSource: true },
      { moduleFileName: 'claude-included-additional.md', removeSource: false },
    ])
  })
})
