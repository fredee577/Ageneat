import { describe, expect, it, vi } from 'vitest'
import { organizeItem } from '../contracts/organize-report'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { NativeGateway } from './ports/native-gateway'
import type { OrganizeExecutionSummaryInput } from './session-load-summary'
import { createInitialPresets } from './create-initial-presets'

const resource = (id: string, kind: LibraryResource['kind']): LibraryResource => ({
  id,
  kind,
  name: id,
  description: '',
  path: id,
  tags: [],
  estimatedTokens: 0,
})

const catalog: LibraryCatalog = {
  resources: [
    resource('instruction/claude-main', 'instruction'),
    resource('skill/claude-review', 'skill'),
    resource('skill/shared-workflow', 'skill'),
    resource('mcp/claude-docs', 'mcp'),
    resource('plugin/codex/browser', 'plugin'),
  ],
  unavailableCount: 0,
}

function execution(): OrganizeExecutionSummaryInput {
  const skippedSkillPath = '.claude/skills/keep-local'
  return {
    instructionResult: {
      modules: [{ agentId: 'claude', originalPath: '.claude/CLAUDE.md', moduleFileName: 'claude-main.md', resourceId: 'instruction/claude-main', sourceAction: 'remove', sourceType: 'main' }],
    },
    preparedInstructions: null,
    preparedSkills: null,
    skillResult: {
      skills: [
        { agentId: 'claude', originalPath: '.claude/skills/review', libraryPath: 'skills/claude-review', resourceId: 'skill/claude-review', sourceMode: 'move' },
        { agentId: 'claude', originalPath: skippedSkillPath, libraryPath: 'skills/keep-local', resourceId: 'skill/keep-local', sourceMode: 'copy' },
        { agentId: 'agentsSharedSkills', originalPath: '.agents/skills/workflow', libraryPath: 'skills/shared-workflow', resourceId: 'skill/shared-workflow', sourceMode: 'copy' },
      ],
    },
    resourceResult: {
      mcps: [
        { agentId: 'claude', name: 'docs', resourceId: 'mcp/claude-docs', action: 'userScopeDisable', userState: 'disabled' },
        { agentId: 'claude', name: 'kept', resourceId: 'mcp/kept', action: 'userSkip', userState: 'unchanged' },
      ],
      plugins: [
        { agentId: 'codex', name: 'browser', resourceId: 'plugin/codex/browser', action: 'userScopeDisable', userState: 'disabled' },
        { agentId: 'codex', name: 'kept', resourceId: 'plugin/codex/kept', action: 'userSkip', userState: 'unchanged' },
      ],
    },
    userSkippedItemIds: [organizeItem('skill', 'claude', skippedSkillPath).itemId],
  }
}

describe('首次环境预设', () => {
  it('按 Agent 写入成功资源，排除跳过项与未成功写入项', async () => {
    const savePreset = vi.fn(async (request) => ({ ok: true as const, value: resource(request.preset.resourceId, 'preset') }))
    const gateway = { readLibrary: async () => ({ ok: true as const, value: catalog }), savePreset } as unknown as NativeGateway

    const summary = await createInitialPresets({ execution: execution(), targetAgentIds: ['claude', 'codex'] }, gateway)

    expect(summary).toEqual({ createdAgentIds: ['claude', 'codex'], existingAgentIds: [], failed: [] })
    expect(savePreset).toHaveBeenCalledTimes(2)
    expect(savePreset.mock.calls[0][0]).toEqual({
      expectedChecksum: null,
      preset: {
        resourceId: 'preset/initial-claude',
        type: 'preset',
        name: 'Previous setup · Claude',
        note: 'Previous Claude setup saved during initialization. / 初始化时保存的 Claude 原有配置。',
        agentId: 'all',
        resources: [
          { resourceId: 'instruction/claude-main', order: 0 },
          { resourceId: 'skill/claude-review' },
          { resourceId: 'skill/shared-workflow' },
          { resourceId: 'mcp/claude-docs' },
        ],
      },
    })
    expect(savePreset.mock.calls[1][0]).toEqual({
      expectedChecksum: null,
      preset: {
        resourceId: 'preset/initial-codex',
        type: 'preset',
        name: 'Previous setup · Codex',
        note: 'Previous Codex setup saved during initialization. / 初始化时保存的 Codex 原有配置。',
        agentId: 'codex',
        resources: [
          { resourceId: 'skill/shared-workflow' },
          { resourceId: 'plugin/codex/browser' },
        ],
      },
    })
  })

  it('不覆盖已有首次预设，并让单个保存失败不影响其他 Agent', async () => {
    const savePreset = vi.fn(async (request) => request.preset.agentId === 'codex'
      ? { ok: false as const, error: { code: 'operationFailed' as const, params: { reason: 'diskFull' } } }
      : { ok: true as const, value: resource(request.preset.resourceId, 'preset') })
    const gateway = {
      readLibrary: async () => ({ ok: true as const, value: { ...catalog, resources: [...catalog.resources, resource('preset/initial-claude', 'preset')] } }),
      savePreset,
    } as unknown as NativeGateway

    const summary = await createInitialPresets({ execution: execution(), targetAgentIds: ['claude', 'codex'] }, gateway)

    expect(summary.existingAgentIds).toEqual(['claude'])
    expect(summary.createdAgentIds).toEqual([])
    expect(summary.failed).toEqual([{ agentId: 'codex', error: { code: 'operationFailed', params: { reason: 'diskFull' } } }])
    expect(savePreset).toHaveBeenCalledTimes(1)
  })
})

it('初始化预设排除 readonly MCP 和 Plugin，过滤后无 Plugin 则为通用预设', async () => {
  const protectedIds = new Set(['mcp/claude-docs', 'plugin/codex/browser'])
  const savePreset = vi.fn(async (request) => ({ ok: true as const, value: resource(request.preset.resourceId, 'preset') }))
  const gateway = { readLibrary: async () => ({ ok: true as const, value: { ...catalog, resources: catalog.resources.map(item => protectedIds.has(item.id) ? { ...item, access: 'readOnly' as const } : item) } }), savePreset } as unknown as NativeGateway
  const summary = await createInitialPresets({ execution: execution(), targetAgentIds: ['claude', 'codex'] }, gateway)
  expect(summary.failed).toEqual([])
  expect(savePreset).toHaveBeenCalledTimes(2)
  for (const [request] of savePreset.mock.calls) {
    expect(request.preset.agentId).toBe('all')
    expect(request.preset.resources.some((ref: { resourceId: string }) => protectedIds.has(ref.resourceId))).toBe(false)
  }
})
