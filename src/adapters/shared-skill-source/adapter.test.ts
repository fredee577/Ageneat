import { describe, expect, it } from 'vitest'
import { SharedSkillSourceAdapter } from './adapter'

describe('SharedSkillSourceAdapter', () => {
  it('将 ~/.agents/skills 下的实体 Skill 转为独立共享来源', () => {
    const adapter = new SharedSkillSourceAdapter()
    const report = adapter.interpretScan({
      agentsRootAvailable: true,
      files: [
        file('/Users/example/.agents/skills/review/SKILL.md', '---\ndescription: Review code\n---\n# Review'),
        file('/Users/example/.agents/skills/review/references/checklist.md', '# Checklist'),
      ],
      skippedPaths: [],
    })

    expect(adapter.createScanRequest()).toEqual({ agentId: 'agentsSharedSkills', relativePaths: ['.agents/skills'] })
    expect(report).toEqual(expect.objectContaining({
      agentsRootAvailable: true,
      sourceId: 'agentsSharedSkills',
      symlinkPaths: [],
    }))
    expect(report.resources).toEqual([expect.objectContaining({
      description: 'Review code',
      extraFileCount: 1,
      kind: 'skill',
      name: 'review',
      sourcePath: '/Users/example/.agents/skills/review',
    })])
    expect(adapter.createUserBackupPlan(report, 'move', ['.agents/skills/review'])).toEqual({
      agentId: 'agentsSharedSkills',
      entries: [{ modules: ['skill'], originalPath: '.agents/skills/review', plannedOperation: 'move' }],
    })
    expect(adapter.createUserBackupPlan(report, 'copy')).toEqual({ agentId: 'agentsSharedSkills', entries: [] })
    expect(adapter.createSkillOrganizeCandidates(report, 'copy').candidates).toEqual([expect.objectContaining({
      agentId: 'agentsSharedSkills',
      originalPath: '.agents/skills/review',
      removeSource: false,
      sourceMode: 'copy',
    })])
  })

  it('共享软链接只复制目标实体，并在选中整理时备份后删除链接节点', () => {
    const adapter = new SharedSkillSourceAdapter()
    const report = adapter.interpretScan({
      agentsRootAvailable: true,
      files: [{
        ...file('/Users/example/.agents/skills/link/SKILL.md', '# Link'),
        resolvedPath: '/Users/example/custom-skills/link/SKILL.md',
      }],
      skippedPaths: [],
      symlinkPaths: ['/Users/example/.agents/skills/link'],
    })

    expect(adapter.createUserBackupPlan(report, 'move')).toEqual({
      agentId: 'agentsSharedSkills',
      entries: [{
        expectedEntryType: 'symlink',
        modules: ['skill'],
        originalPath: '.agents/skills/link',
        plannedOperation: 'remove',
      }],
    })
    expect(adapter.createSkillOrganizeCandidates(report, 'move').candidates).toEqual([expect.objectContaining({
      expectedEntryType: 'symlink',
      removeSource: true,
      sourceMode: 'copy',
    })])
  })
})

function file(sourcePath: string, content: string) {
  return {
    content,
    resolvedPath: sourcePath,
    sizeBytes: new TextEncoder().encode(content).byteLength,
    sourcePath,
  }
}
