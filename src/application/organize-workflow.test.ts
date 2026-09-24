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
  it('不挂载 React 也会在预检与备份后暂停，显式开始才执行整理', async () => {
    const calls: string[] = []
    const workflow = createOrganizeWorkflow(options(calls))
    const listener = vi.fn()
    const unsubscribe = workflow.subscribe(listener)
    await Promise.all([workflow.start(), workflow.start()])
    expect(calls).toEqual(['prepareInstruction', 'prepareSkill', 'prepareResource', 'backup'])
    expect(workflow.getSnapshot().completed).toBe(false)
    await Promise.all([workflow.startOrganize(), workflow.startOrganize()])
    expect(calls).toEqual(['prepareInstruction', 'prepareSkill', 'prepareResource', 'backup', 'instruction', 'skill', 'resource', 'complete'])
    expect(workflow.getSnapshot().completed).toBe(true)
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })

  it('预检或备份失败不执行写入；执行中失败不执行后续资源', async () => {
    for (const point of ['onPrepareSkills', 'onCreateBackup', 'onOrganizeSkills'] as const) {
      const calls: string[] = []
      const dependencies = options(calls)
      dependencies[point] = async () => ({ ok: false, error })
      const workflow = createOrganizeWorkflow(dependencies)
      await workflow.start()
      if (point === 'onOrganizeSkills') await workflow.startOrganize()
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
    await workflow.startOrganize()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, error })
  })

  it('冲突必须明确选择，双击开始仅执行一次', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onPrepareResources = async () => ({ ok: true, value: {
      ...resources,
      mcps: [{ definition: { command: 'example' }, definitionTransport: 'stdio', source: { agentId: 'claudeCli', path: '.claude.json', checksum: 'file-hash', content: '{}', files: [], textFiles: {} }, agentId: 'claudeCli', name: 'example', originalPath: '.claude.json', checksum: 'hash', resourceId: 'mcp/example', transport: 'stdio', libraryStatus: 'existing' }],
      conflicts: [{ kind: 'mcp', candidateKey: 'mcp:claudeCli:.claude.json:example', name: 'example', existingName: 'example', existingChecksum: 'old', existingPath: 'old', existingRevealPath: 'old', existingSource: 'library', candidateRevealPath: 'source' }],
    } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start()
    expect(calls).not.toContain('instruction')
    await workflow.startOrganize()
    expect(calls).not.toContain('instruction')
    workflow.changeResolution('resource:mcp:claudeCli:.claude.json:example', 'replace')
    await Promise.all([workflow.startOrganize(), workflow.startOrganize()])
    expect(calls.filter((call) => call === 'resource')).toHaveLength(1)
    expect(workflow.getSnapshot().completed).toBe(true)
  })
})

describe('整理错误延后反馈', () => {
  const issue = { phase: 'execute' as const, operation: 'removeSource', agentId: 'claudeCli' as const, kind: 'skill' as const, itemId: 'bad', sourcePath: '.claude/skills/bad', error, effect: 'unchanged' as const }

  it('局部错误继续后续阶段，结束前不弹窗，关闭后不能重跑', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onOrganizeSkills = async () => ({ ok: true, value: { skills: [], issues: [issue], outcomes: [] } })
    dependencies.onOrganizeResources = async () => {
      expect(workflow.getSnapshot().issuesVisible).toBe(false)
      calls.push('resource')
      return { ok: true, value: { mcps: [], plugins: [], apiKeys: [] } }
    }
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start(); await workflow.startOrganize()
    expect(calls).toContain('resource')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: true, blocked: false, issuesVisible: true, stageStatuses: { skill: 'done' } })
    workflow.dismissError()
    await workflow.startOrganize()
    expect(workflow.getSnapshot()).toMatchObject({ issuesVisible: false, issues: [issue] })
    expect(calls.filter((call) => call === 'resource')).toHaveLength(1)
  })

  it('部分执行仍处理独立后续阶段，但不落盘为完成', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onOrganizeSkills = async () => ({ ok: true, value: { skills: [], issues: [{ ...issue, effect: 'partial' }] } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start(); await workflow.startOrganize()
    expect(calls).toContain('resource')
    expect(calls).not.toContain('complete')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: false, blocked: true, issuesVisible: true })
  })

  it('全部预检失败也结束并反馈，不创建空备份或停留在等待', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onPrepareSkills = async () => ({ ok: true, value: { candidates: [], conflicts: [], issues: [{ ...issue, phase: 'preflight' }] } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start()
    expect(calls).not.toContain('backup')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: true, issuesVisible: true })
  })

  it('公共故障保留之前的问题并停止后续执行，关闭弹窗不解除阻断', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onOrganizeSkills = async () => ({ ok: true, value: { skills: [], issues: [issue], blocked: true } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.start(); await workflow.startOrganize(); workflow.dismissError()
    expect(calls).not.toContain('resource')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: false, blocked: true, issuesVisible: false, issues: [issue] })
  })
})
