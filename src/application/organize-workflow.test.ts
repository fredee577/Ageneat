import { describe, expect, it, vi } from 'vitest'
import { createOrganizeWorkflow, type OrganizeWorkflowOptions } from './organize-workflow'
import type { NativeBackupResult } from '../contracts/backup'
import type { NativePrepareResourceOrganizeResult } from '../contracts/resource-organize'

const backup: NativeBackupResult = { backupId: 'fixture', backupPath: '', agentIds: [], agentBackups: [], entries: [] }
const error = { code: 'preconditionFailed' as const, params: {} }
const resources: NativePrepareResourceOrganizeResult = { apiKeys: [], mcps: [], plugins: [], conflicts: [] }
function options(calls: string[]): OrganizeWorkflowOptions {
  return {
    onPrepareInstructions: async () => { calls.push('prepareInstruction'); return { ok: true, value: { candidates: [] } } },
    onPrepareSkills: async () => { calls.push('prepareSkill'); return { ok: true, value: { candidates: [], conflicts: [] } } },
    onPrepareResources: async () => { calls.push('prepareResource'); return { ok: true, value: resources } },
    onCreateBackup: async () => { calls.push('backup'); return { ok: true, value: backup } },
    onOrganizeInstructions: async () => { calls.push('instruction'); return { ok: true, value: { modules: [] } } },
    onOrganizeSkills: async () => { calls.push('skill'); return { ok: true, value: { skills: [] } } },
    onOrganizeResources: async () => { calls.push('resource'); return { ok: true, value: { mcps: [], plugins: [], apiKeys: [] } } },
    onOrganizationComplete: async () => { calls.push('complete'); return { ok: true, value: undefined } },
  }
}

describe('独立整理流程', () => {
  it('不挂载 React 即可执行完整流程，重复启动不会重复写入', async () => {
    const calls: string[] = []
    const workflow = createOrganizeWorkflow(options(calls))
    const listener = vi.fn()
    const unsubscribe = workflow.subscribe(listener)
    await Promise.all([workflow.start(), workflow.start()])
    expect(calls).toEqual(['prepareInstruction', 'prepareSkill', 'prepareResource', 'backup', 'instruction', 'skill', 'resource', 'complete'])
    expect(workflow.getSnapshot().completed).toBe(true)
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })

  it('预检或备份失败不执行写入；中途失败不执行后续资源', async () => {
    for (const point of ['onPrepareSkills', 'onCreateBackup', 'onOrganizeSkills'] as const) {
      const calls: string[] = []
      const dependencies = options(calls)
      dependencies[point] = async () => ({ ok: false, error })
      const workflow = createOrganizeWorkflow(dependencies)
      await workflow.start()
      expect(workflow.getSnapshot().error).toEqual(error)
      expect(workflow.getSnapshot().completed).toBe(false)
      expect(calls).not.toContain('resource')
      expect(calls).not.toContain('complete')
      if (point !== 'onOrganizeSkills') expect(calls).not.toContain('instruction')
    }
  })

  it('完成阶段持久化失败不显示整理完成', async () => {
    const dependencies = options([])
    dependencies.onOrganizationComplete = async () => ({ ok: false, error })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, error })
  })

  it('冲突必须明确选择，双击确认仅执行一次', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onPrepareResources = async () => ({ ok: true, value: {
      ...resources,
      mcps: [{ definition: { command: 'example' }, definitionTransport: 'stdio', source: { agentId: 'claudeCli', path: '.claude.json', checksum: 'file-hash', content: '{}', files: [], textFiles: {} }, agentId: 'claudeCli', name: 'example', originalPath: '.claude.json', checksum: 'hash', resourceId: 'mcp/example', transport: 'stdio', libraryStatus: 'existing' }],
      conflicts: [{ kind: 'mcp', candidateKey: 'mcp:.claude.json:example', name: 'example', existingName: 'example', existingChecksum: 'old', existingPath: 'old', existingRevealPath: 'old', existingSource: 'library', candidateRevealPath: 'source' }],
    } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start()
    expect(calls).not.toContain('instruction')
    await workflow.continueAfterConflicts()
    expect(calls).not.toContain('instruction')
    workflow.changeResolution('resource:mcp:.claude.json:example', 'replace')
    await Promise.all([workflow.continueAfterConflicts(), workflow.continueAfterConflicts()])
    expect(calls.filter((call) => call === 'resource')).toHaveLength(1)
    expect(workflow.getSnapshot().completed).toBe(true)
  })
})
