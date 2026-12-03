import { describe, expect, it, vi } from 'vitest'
import { createOrganizeWorkflow, type OrganizeWorkflowOptions } from './organize-workflow'
import type { NativeBackupResult } from '../contracts/backup'
import type { NativePrepareResourceOrganizeResult } from '../contracts/resource-organize'

const backup: NativeBackupResult = { backupId: 'fixture', backupPath: '', agentIds: [], agentBackups: [], entries: [] }
const error = { code: 'preconditionFailed' as const, params: {} }
const resources: NativePrepareResourceOrganizeResult = { mcps: [], plugins: [], conflicts: [] }
const instruction = { agentId: 'claude' as const, originalPath: '.claude/CLAUDE.md', sourceType: 'main' as const, checksum: 'hash', moduleFileName: 'main.md', resourceId: 'instruction/main' }
function options(calls: string[]): OrganizeWorkflowOptions {
  return {
    onPrepareInstructions: async () => { calls.push('prepareInstruction'); return { ok: true, value: { candidates: [instruction] } } },
    onPrepareSkills: async () => { calls.push('prepareSkill'); return { ok: true, value: { candidates: [], conflicts: [] } } },
    onPrepareResources: async () => { calls.push('prepareResource'); return { ok: true, value: resources } },
    onCreateBackup: async () => { calls.push('backup'); return { ok: true, value: backup } },
    onOrganizeInstructions: async () => { calls.push('instruction'); return { ok: true, value: { modules: [] } } },
    onOrganizeSkills: async () => { calls.push('skill'); return { ok: true, value: { skills: [] } } },
    onOrganizeResources: async () => { calls.push('resource'); return { ok: true, value: { mcps: [], plugins: [] } } },
    onOrganizationComplete: async () => { calls.push('complete'); return { ok: true, value: undefined } },
  }
}

describe('独立整理流程', () => {
  it('不挂载 React 也会在预检后暂停，显式开始才备份并整理', async () => {
    const calls: string[] = []
    const workflow = createOrganizeWorkflow(options(calls))
    const listener = vi.fn()
    const unsubscribe = workflow.subscribe(listener)
    await Promise.all([workflow.prepareOrganize(), workflow.prepareOrganize()])
    expect(calls).toEqual(['prepareInstruction', 'prepareSkill', 'prepareResource'])
    expect(workflow.getSnapshot().completed).toBe(false)
    await Promise.all([workflow.startOrganize(), workflow.startOrganize()])
    expect(calls).toEqual(['prepareInstruction', 'prepareSkill', 'prepareResource', 'backup', 'instruction', 'skill', 'resource', 'complete'])
    expect(workflow.getSnapshot().completed).toBe(true)
    expect(listener).toHaveBeenCalled()
    unsubscribe()
  })

  it('等待备份完成期间不执行整理，也不重复启动备份', async () => {
    const calls: string[] = []
    let finishBackup!: () => void
    const waiting = new Promise<void>(resolve => { finishBackup = resolve })
    const dependencies = options(calls)
    dependencies.onCreateBackup = async () => {
      calls.push('backup')
      await waiting
      return { ok: true, value: backup }
    }
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize()
    expect(workflow.getSnapshot().status).toBe('pending')
    const running = workflow.startOrganize()
    await workflow.startOrganize()
    expect(calls.filter(call => call === 'backup')).toHaveLength(1)
    expect(calls).not.toContain('instruction')
    expect(workflow.getSnapshot().executing).toBe(true)
    finishBackup()
    await running
    expect(calls.indexOf('backup')).toBeLessThan(calls.indexOf('instruction'))
    expect(workflow.getSnapshot().completed).toBe(true)
  })

  it.each(['onPrepareSkills', 'onOrganizeSkills'] as const)('%s 单阶段失败继续独立阶段并汇总', async point => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies[point] = async () => ({ ok: false, error })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize()
    await workflow.startOrganize()
    expect(calls).toContain('resource')
    expect(calls).toContain('complete')
    expect(workflow.getSnapshot()).toMatchObject({ completed: true, blocked: false, issuesVisible: true, issues: [expect.objectContaining({ error })] })
  })

  it('备份失败不执行未经保护的写入', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onCreateBackup = async () => ({ ok: false, error })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize(); await workflow.startOrganize()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, blocked: true, error })
    expect(calls).not.toContain('instruction')
    expect(calls).not.toContain('resource')
  })

  it('完成阶段持久化失败不显示整理完成', async () => {
    const dependencies = options([])
    dependencies.onOrganizationComplete = async () => ({ ok: false, error })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize()
    await workflow.startOrganize()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, error })
  })

  it('冲突必须明确选择，双击开始仅执行一次', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onPrepareResources = async () => ({ ok: true, value: {
      ...resources,
      mcps: [{ definition: { command: 'example' }, definitionTransport: 'stdio', source: { agentId: 'claude', path: '.claude.json', checksum: 'file-hash', content: '{}', files: [], textFiles: {} }, agentId: 'claude', name: 'example', originalPath: '.claude.json', checksum: 'hash', resourceId: 'mcp/example', transport: 'stdio', libraryStatus: 'existing' }],
      conflicts: [{ kind: 'mcp', candidateKey: 'mcp:claude:.claude.json:example', name: 'example', existingName: 'example', existingChecksum: 'old', existingPath: 'old', existingRevealPath: 'old', existingSource: 'library', candidateRevealPath: 'source' }],
    } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize()
    expect(calls).not.toContain('instruction')
    await workflow.startOrganize()
    expect(calls).not.toContain('instruction')
    workflow.changeResolution('resource:mcp:claude:.claude.json:example', 'replace')
    await Promise.all([workflow.startOrganize(), workflow.startOrganize()])
    expect(calls.filter((call) => call === 'resource')).toHaveLength(1)
    expect(workflow.getSnapshot().completed).toBe(true)
  })
})

describe('整理错误延后反馈', () => {
  const issue = { phase: 'execute' as const, operation: 'removeSource', agentId: 'claude' as const, kind: 'skill' as const, itemId: 'bad', sourcePath: '.claude/skills/bad', error, effect: 'unchanged' as const }

  it('局部错误继续后续阶段，结束前不弹窗，关闭后不能重跑', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onOrganizeSkills = async () => ({ ok: true, value: { skills: [], issues: [issue], outcomes: [] } })
    dependencies.onOrganizeResources = async () => {
      expect(workflow.getSnapshot().issuesVisible).toBe(false)
      calls.push('resource')
      return { ok: true, value: { mcps: [], plugins: [] } }
    }
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize(); await workflow.startOrganize()
    expect(calls).toContain('resource')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: true, blocked: false, issuesVisible: true, stageStatuses: { skill: 'failed' } })
    workflow.dismissError()
    await workflow.startOrganize()
    expect(workflow.getSnapshot()).toMatchObject({ issuesVisible: false, issues: [issue] })
    expect(calls.filter((call) => call === 'resource')).toHaveLength(1)
  })

  it('部分执行保留失败提示，并继续后续阶段和结果汇总', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onOrganizeSkills = async () => ({ ok: true, value: { skills: [], issues: [{ ...issue, effect: 'partial' }] } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize(); await workflow.startOrganize()
    expect(calls).toContain('resource')
    expect(calls).toContain('complete')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: true, blocked: false, issuesVisible: true, issues: [expect.objectContaining({ effect: 'partial' })] })
  })

  it('全部预检失败也结束并反馈，不创建空备份或停留在等待', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onPrepareInstructions = async () => ({ ok: true, value: { candidates: [] } })
    dependencies.onPrepareSkills = async () => ({ ok: true, value: { candidates: [], conflicts: [], issues: [{ ...issue, phase: 'preflight' }] } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize()
    expect(calls).not.toContain('backup')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: true, issuesVisible: true })
  })

  it('公共故障保留之前的问题并停止后续执行，关闭弹窗不解除阻断', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onOrganizeSkills = async () => ({ ok: true, value: { skills: [], issues: [issue], blocked: true } })
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize(); await workflow.startOrganize(); workflow.dismissError()
    expect(calls).not.toContain('resource')
    expect(workflow.getSnapshot()).toMatchObject({ finished: true, completed: false, blocked: true, issuesVisible: false, issues: [issue] })
  })
})

describe('确定无操作时跳过备份', () => {
  const source = { agentId: 'claude' as const, path: '.claude/settings.json', checksum: 'hash', content: '{}', files: [], textFiles: {} }
  const plugin: NativePrepareResourceOrganizeResult['plugins'][number] = {
    agentId: 'claude', identifier: 'example', name: 'example', originalPath: '.claude/plugins/example',
    settingsPath: source.path, source, settings: source, manifest: {}, catalog: {}, libraryResourceId: 'plugin/example',
    nativeEnabled: false, checksum: 'hash', libraryAction: 'upToDate', libraryStatus: 'existing', resourceId: 'plugin/example', userEnabled: false,
  }
  function noOpOptions(calls: string[], prepared = resources): OrganizeWorkflowOptions {
    return { ...options(calls),
      onPrepareInstructions: async () => ({ ok: true, value: { candidates: [] } }),
      onPrepareResources: async () => ({ ok: true, value: prepared }),
    }
  }

  it.each([resources, { ...resources, plugins: [plugin] }])('无操作直接完成，重复启动不会备份或执行', async (prepared) => {
    const calls: string[] = []
    const created = vi.fn()
    const workflow = createOrganizeWorkflow({ ...noOpOptions(calls, prepared), onBackupCreated: created })
    await workflow.prepareOrganize()
    await workflow.prepareOrganize()
    await workflow.startOrganize()
    expect(calls).toEqual(['prepareSkill', 'complete'])
    expect(created).not.toHaveBeenCalled()
    expect(workflow.getSnapshot()).toMatchObject({ status: 'skipped', result: null, completed: true, finished: true, issuesVisible: false, preparationComplete: true })
    expect(Object.values(workflow.getSnapshot().stageStatuses).every((status) => status === 'done')).toBe(true)
  })

  it('无预检回调也不会创建空备份', async () => {
    const calls: string[] = []
    const workflow = createOrganizeWorkflow({ ...noOpOptions(calls), onPrepareInstructions: undefined, onPrepareSkills: undefined, onPrepareResources: undefined })
    await workflow.prepareOrganize()
    expect(calls).toEqual(['complete'])
  })

  it.each([
    { ...resources, plugins: [{ ...plugin, userEnabled: true }] },
    { ...resources, plugins: [{ ...plugin, libraryAction: 'update' as const }] },
    { ...resources, plugins: [{ ...plugin, libraryAction: 'register' as const }] },
    { ...resources, conflicts: [{ kind: 'plugin' as const, candidateKey: 'example', existingChecksum: 'hash', existingName: 'example', existingPath: 'example', existingRevealPath: 'example', existingSource: 'library', candidateRevealPath: 'example', name: 'example' }] },
    { ...resources, plugins: [plugin], issues: [{ phase: 'preflight' as const, operation: 'prepare', error, effect: 'unchanged' as const }] },
  ])('实际操作、冲突或预检问题在确认前均不备份', async (prepared) => {
    const calls: string[] = []
    const workflow = createOrganizeWorkflow(noOpOptions(calls, prepared))
    await workflow.prepareOrganize()
    expect(calls).not.toContain('backup')
    expect(workflow.getSnapshot().completed).toBe(false)
  })

  it('无操作完成状态保存失败仍然反馈错误', async () => {
    const calls: string[] = []
    const workflow = createOrganizeWorkflow({ ...noOpOptions(calls), onOrganizationComplete: async () => ({ ok: false, error }) })
    await workflow.prepareOrganize()
    expect(calls).not.toContain('backup')
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, finished: true, blocked: true, issuesVisible: true })
    expect(workflow.getSnapshot().issues[0].phase).toBe('completion')
  })
})

describe('末尾静默入库', () => {
  it('仅入库时等待 Start Organize，不创建备份；失败仍完成且不提示', async () => {
    const onCreateBackup = vi.fn()
    const onLibraryOnly = vi.fn(async () => { throw new Error('write failed') })
    const onOrganizationComplete = vi.fn(async () => ({ ok: true as const, value: undefined }))
    const workflow = createOrganizeWorkflow({ onCreateBackup, onLibraryOnly, onOrganizationComplete })
    await workflow.prepareOrganize()
    expect(workflow.getSnapshot()).toMatchObject({ status: 'skipped', finished: false })
    expect(onLibraryOnly).not.toHaveBeenCalled()
    await workflow.startOrganize()
    expect(onCreateBackup).not.toHaveBeenCalled()
    expect(onLibraryOnly).toHaveBeenCalledTimes(1)
    expect(onOrganizationComplete).toHaveBeenCalledTimes(1)
    expect(workflow.getSnapshot()).toMatchObject({ completed: true, finished: true, issues: [], issuesVisible: false })
  })

  it('用户整理优先，静默入库完成后再落盘完成状态', async () => {
    const calls: string[] = []
    const dependencies = options(calls)
    dependencies.onLibraryOnly = async () => { calls.push('libraryOnly') }
    const workflow = createOrganizeWorkflow(dependencies)
    await workflow.prepareOrganize()
    expect(calls).not.toContain('libraryOnly')
    await workflow.startOrganize()
    expect(calls.slice(-3)).toEqual(['resource', 'libraryOnly', 'complete'])
  })
})
