import { organizeItem } from '../../../contracts/organize-report'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { NativeOrganizeSkillsResult, PreparedSkillCandidate } from '../../../contracts/skill-organize'

let buildSkillExecutionRows: typeof import('./backup-step').buildSkillExecutionRows
let getOrganizeHeaderStatus: typeof import('./backup-step').getOrganizeHeaderStatus

beforeAll(async () => {
  vi.stubGlobal('window', { location: { hostname: '127.0.0.1', port: '1420', protocol: 'http:' } })
  ;({ buildSkillExecutionRows, getOrganizeHeaderStatus } = await import('./backup-step'))
})

describe('buildSkillExecutionRows', () => {
  it.each([
    ['.ageneat/library/skills/demo', 'ageneatLibrary'],
    ['.ageneat/library-other/skills/demo', 'external'],
    ['other/ageneat/library/demo', 'external'],
  ])('只按真实 Library 路径边界标记来源：%s', (path, source) => {
    const item = candidate({ expectedEntryType: 'symlink', entityScope: 'externalTarget', resolvedEntityPath: path })
    const rows = buildSkillExecutionRows([item], {}, [], null, 'pending')
    const target = rows.find(row => row.id.endsWith(':target'))
    expect(target?.cells.slice(2)).toEqual(['symlinkTarget', source, 'copy'])
    expect(target?.sourcePath).toBe(`~/${path}`)
  })

  it('将同批迁移本体的未选软链接展示为 relink 和 Done', () => {
    const candidates = [
      candidate({
        agentId: 'claude',
        entityScope: 'scannedTarget',
        expectedEntryType: 'symlink',
        originalPath: '.claude/skills/shared-skill',
        removeSource: false,
        resolvedEntityPath: '.agents/skills/shared-skill',
        sourceMode: 'copy',
      }),
      candidate({
        agentId: 'agentsSharedSkills',
        entityScope: 'source',
        expectedEntryType: 'directory',
        originalPath: '.agents/skills/shared-skill',
        removeSource: true,
        resolvedEntityPath: '.agents/skills/shared-skill',
        sourceMode: 'move',
      }),
    ]
    const result: NativeOrganizeSkillsResult = {
      skills: candidates.map((item) => ({
        agentId: item.agentId,
        libraryPath: 'skills/shared-skill',
        originalPath: item.originalPath,
        resourceId: item.resourceId,
        sourceMode: item.sourceMode,
      })),
    }

    const rows = buildSkillExecutionRows(candidates, {}, [], result, 'done')
    const linkRow = rows.find((row) => row.id === organizeItem('skill', 'claude', '.claude/skills/shared-skill').itemId)

    expect(linkRow).toMatchObject({ cells: expect.arrayContaining(['relink']), status: 'done' })
  })
})

describe('getOrganizeHeaderStatus', () => {
  const base = {
    backupStatus: 'done' as const,
    finished: false,
    hasIssues: false,
    hasUnresolvedConflicts: false,
    isOrganizeRunning: false,
    preparationComplete: true,
  }

  it.each([
    [{ ...base, preparationComplete: false }, 'prechecking'],
    [{ ...base, backupStatus: 'running' as const }, 'creatingBackup'],
    [{ ...base, hasUnresolvedConflicts: true }, 'resolvingConflicts'],
    [{ ...base, isOrganizeRunning: true }, 'organizing'],
    [{ ...base, backupStatus: 'skipped' as const, isOrganizeRunning: true }, 'finalCheck'],
    [{ ...base, finished: true }, 'complete'],
    [{ ...base, finished: true, hasIssues: true }, 'completeWithIssues'],
  ] as const)('按工作流阶段返回 %s', (input, expected) => {
    expect(getOrganizeHeaderStatus(input)).toBe(expected)
  })
})

function candidate(overrides: Partial<PreparedSkillCandidate>): PreparedSkillCandidate {
  return {
    agentId: 'claude',
    checksum: 'sha256:test',
    description: 'Test skill',
    entityScope: 'source',
    expectedEntryType: 'directory',
    importOrigin: 'shared',
    libraryStatus: 'new',
    originalPath: '.agents/skills/shared-skill',
    removeSource: true,
    resolvedEntityPath: '.agents/skills/shared-skill',
    resourceId: 'skill/shared-skill',
    skillName: 'shared-skill',
    sourceMode: 'move',
    ...overrides,
  }
}
