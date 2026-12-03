import { describe, expect, it } from 'vitest'
import fixtures from './fixtures/skill-metadata.json'
import { skillDescription } from './skill-metadata'
import { ClaudeAdapter } from './claude/adapter'
import { CodexAdapter } from './codex/adapter'
import { SharedSkillAdapter } from './shared-skill-source/adapter'
import { claudeRules, codexRules, sharedSkillRules } from './agent-rules'

describe('共享 Skill 展示解析', () => {
  for (const sample of fixtures) it(sample.label, () => {
    expect(skillDescription(sample.content)).toBe(sample.description)
    for (const [adapter, rules] of [[new ClaudeAdapter(), claudeRules], [new CodexAdapter(), codexRules]] as const) {
      const path = `/home/example/${rules.skillRoot}/demo/SKILL.md`
      const report = adapter.interpretUserScan('skill', { rootAvailable: true, skippedPaths: [], files: [{ sourcePath: path, resolvedPath: path, content: sample.content, sizeBytes: sample.content.length }] })
      expect(report.resources).toHaveLength(1)
      expect(report.resources[0]).toMatchObject({ name: 'demo', description: sample.description })
    }
    const path = `/home/example/${sharedSkillRules.skillRoot}/demo/SKILL.md`
    const report = new SharedSkillAdapter().interpretScan({ agentsRootAvailable: true, skippedPaths: [], files: [{ sourcePath: path, resolvedPath: path, content: sample.content, sizeBytes: sample.content.length }] })
    expect(report.resources).toHaveLength(1)
    expect(report.resources[0]).toMatchObject({ name: 'demo', description: sample.description })
  })
  it('保留原有宽松展示口径，不把未闭合正文作为元信息', () => {
    expect(skillDescription(null)).toBeNull()
    expect(skillDescription('---\nname: demo\ndescription: ignored')).toBeNull()
    expect(skillDescription('---\ndescription: first\ndescription: second\n---')).toBe('first')
    expect(skillDescription('---\ndescription: |\n  multiline\n---')).toBe('multiline')
  })
})
