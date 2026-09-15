import { describe, expect, it } from 'vitest'
import { applyNewInstructionToSessionLoad, createSessionLoadSummaries } from './session-load-summary'
import type { ScanReport } from '../contracts/scan-result'

describe('session load summary', () => {
  it('全部整理主文件与规则时，以扫描到的 Instruction 总 tokens 作为新提示词对比基线', () => {
    const summaries = createSessionLoadSummaries(report(), {
      instructionResult: { modules: [
        { moduleFileName: 'claude-cli-main-CLAUDE.md', originalPath: '.claude/CLAUDE.md', resourceId: 'instruction/claude-cli-main-claude', sourceAction: 'remove', sourceType: 'main' },
        { moduleFileName: 'claude-cli-rule-style.md', originalPath: '.claude/rules/style.md', resourceId: 'instruction/claude-cli-rule-style', sourceAction: 'remove', sourceType: 'rule' },
      ] },
      preparedInstructions: { candidates: [
        candidate('.claude/CLAUDE.md', 'main'),
        candidate('.claude/rules/style.md', 'rule'),
        candidate('.claude/additional.md', 'included'),
      ] },
      preparedSkills: null,
      resourceResult: null,
      skillResult: null,
    })

    expect(applyNewInstructionToSessionLoad(summaries, 'claudeCli', 40)[0].instructionDeltaTokens).toBe(-160)
  })

  it('未完整整理 Instruction 时只比较主文件，并只统计实际移除或禁用的资源', () => {
    const summaries = createSessionLoadSummaries(report(), {
      instructionResult: null,
      preparedInstructions: null,
      preparedSkills: { candidates: [
        { agentId: 'claudeCli', checksum: 'sha256:a', description: '', entityScope: 'source', expectedEntryType: 'directory', importOrigin: 'native', libraryStatus: 'new', originalPath: '.claude/skills/moved', removeSource: true, resolvedEntityPath: '.claude/skills/moved', resourceId: 'skill/moved', skillName: 'moved', sourceMode: 'move' },
        { agentId: 'agentsSharedSkills', checksum: 'sha256:b', description: '', entityScope: 'source', expectedEntryType: 'directory', importOrigin: 'shared', libraryStatus: 'new', originalPath: '.agents/skills/shared', removeSource: true, resolvedEntityPath: '.agents/skills/shared', resourceId: 'skill/shared', skillName: 'shared', sourceMode: 'move' },
        { agentId: 'claudeCli', checksum: 'sha256:c', description: '', entityScope: 'externalTarget', expectedEntryType: 'symlink', importOrigin: 'native', libraryStatus: 'new', originalPath: '.claude/skills/link', removeSource: false, resolvedEntityPath: '.other/skill', resourceId: 'skill/link', skillName: 'link', sourceMode: 'copy' },
      ], conflicts: [] },
      skillResult: { skills: [
        { agentId: 'claudeCli', libraryPath: 'skills/moved', originalPath: '.claude/skills/moved', resourceId: 'skill/moved', sourceMode: 'move' },
        { agentId: 'agentsSharedSkills', libraryPath: 'skills/shared', originalPath: '.agents/skills/shared', resourceId: 'skill/shared', sourceMode: 'move' },
        { agentId: 'claudeCli', libraryPath: 'skills/link', originalPath: '.claude/skills/link', resourceId: 'skill/link', sourceMode: 'copy' },
      ] },
      resourceResult: {
        apiKeys: [],
        mcps: [{ action: 'userScopeDisable', agentId: 'claudeCli', name: 'github', resourceId: 'mcp/github', userState: 'disabled' }],
        plugins: [
          { action: 'userScopeDisable', agentId: 'claudeCli', name: 'enabled-plugin', resourceId: 'plugin/enabled', userState: 'disabled' },
          { action: 'update', agentId: 'claudeCli', name: 'already-disabled', resourceId: 'plugin/already-disabled', userState: 'disabled' },
        ],
      },
    })

    expect(summaries).toEqual(expect.arrayContaining([
      expect.objectContaining({ agentId: 'claudeCli', instructionBaselineTokens: 100, mcpDisabledCount: 1, pluginDisabledCount: 1, skillRemovedCount: 1 }),
      expect.objectContaining({ agentId: 'agentsSharedSkills', skillRemovedCount: 1 }),
    ]))
  })
})

function report(): ScanReport {
  return {
    agentId: 'claudeCli',
    claudeRootAvailable: true,
    resources: [
      { fullLoadBytes: 400, fullLoadTokens: 100, id: 'main', importOrigin: null, kind: 'instruction', name: 'CLAUDE.md', resolvedPath: '/Users/example/.claude/CLAUDE.md', sourcePath: '/Users/example/.claude/CLAUDE.md', type: 'main' },
      { fullLoadBytes: 300, fullLoadTokens: 70, id: 'rule', importOrigin: null, kind: 'instruction', name: 'style.md', resolvedPath: '/Users/example/.claude/rules/style.md', sourcePath: '/Users/example/.claude/rules/style.md', type: 'rule' },
      { fullLoadBytes: 200, fullLoadTokens: 30, id: 'included', importOrigin: 'claudeMdReference', kind: 'instruction', name: 'additional.md', resolvedPath: '/Users/example/.claude/additional.md', sourcePath: '/Users/example/.claude/additional.md', type: 'included' },
      { agentCount: 0, description: null, enabled: true, hookFileCount: 0, id: 'plugin:enabled', kind: 'plugin', marketplace: 'official', mcpCount: 0, name: 'enabled-plugin', resolvedPath: '/Users/example/.claude/plugins/enabled', scope: 'user', skillCount: 0, sourcePath: '/Users/example/.claude/plugins/enabled', version: null },
      { agentCount: 0, description: null, enabled: false, hookFileCount: 0, id: 'plugin:disabled', kind: 'plugin', marketplace: 'official', mcpCount: 0, name: 'already-disabled', resolvedPath: '/Users/example/.claude/plugins/disabled', scope: 'user', skillCount: 0, sourcePath: '/Users/example/.claude/plugins/disabled', version: null },
    ],
    skippedPaths: [],
  }
}

function candidate(originalPath: string, sourceType: 'main' | 'rule' | 'included') {
  return { checksum: 'sha256:test', moduleFileName: 'module.md', originalPath, resourceId: 'instruction/test', sourceType }
}
