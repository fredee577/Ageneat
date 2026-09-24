import { organizeItem } from '../../../contracts/organize-report'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { NativeOrganizeSkillsResult, PreparedSkillCandidate } from '../../../contracts/skill-organize'

let buildSkillExecutionRows: typeof import('./backup-step').buildSkillExecutionRows

beforeAll(async () => {
  vi.stubGlobal('window', { location: { hostname: '127.0.0.1', port: '1420', protocol: 'http:' } })
  ;({ buildSkillExecutionRows } = await import('./backup-step'))
})

describe('buildSkillExecutionRows', () => {
  it('将同批迁移本体的未选软链接展示为 relink 和 Done', () => {
    const candidates = [
      candidate({
        agentId: 'claudeCli',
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
    const linkRow = rows.find((row) => row.id === organizeItem('skill', 'claudeCli', '.claude/skills/shared-skill').itemId)

    expect(linkRow).toMatchObject({ cells: expect.arrayContaining(['relink']), status: 'done' })
  })
})

function candidate(overrides: Partial<PreparedSkillCandidate>): PreparedSkillCandidate {
  return {
    agentId: 'claudeCli',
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
