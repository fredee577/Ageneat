import { describe, expect, it, vi } from 'vitest'
import { loadInitialization, discoverInitializationAgents, initializationOrganizeOptions } from './initialization-workflow'
import type { NativeGateway } from './ports/native-gateway'
import { createOrganizeWorkflow } from './organize-workflow'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'

const ok = <T>(value: T) => ({ ok: true as const, value })

it('完成统计保留受保护 Instruction 基线，并等待只读复查结果', async () => {
  const onCompleted = vi.fn()
  const gateway = {
    readLibrary: async () => ok({ resources: [] }),
    readAgentLock: async () => ok({}),
    prepareInitialAgentLock: vi.fn(),
    createInitialAgentLock: vi.fn(),
    setInitializationStatus: async () => ok(undefined),
    scanUserResources: async () => ok({ rootAvailable: true, skippedPaths: [], files: [{
      sourcePath: '/home/.claude/CLAUDE.md', resolvedPath: '/home/.claude/CLAUDE.md', sizeBytes: 400, content: 'a'.repeat(400),
    }] }),
  } as unknown as NativeGateway
  const options = initializationOrganizeOptions({
    report: { agentId: 'claude', rootAvailable: true, skippedPaths: [], resources: [{
      kind: 'instruction', type: 'main', id: 'instruction/main', name: 'CLAUDE.md', importOrigin: null,
      sourcePath: '/home/.claude/CLAUDE.md', resolvedPath: '/home/.claude/CLAUDE.md', fullLoadBytes: 400, fullLoadTokens: 100,
    }] },
    selectedKinds: [], sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway,
    resourcePolicies: { builtIn: { topRules: [], globalRules: [{ kind: 'instruction', import: true, access: 'readOnly' }], agentRules: [] }, user: { rules: [] } },
    onBackupCreated: vi.fn(), onCompleted,
  })
  await options.onOrganizationComplete!({ instructionResult: null, preparedInstructions: null, preparedSkills: null, resourceResult: null, skillResult: null })
  expect(onCompleted).toHaveBeenCalledWith([expect.objectContaining({ instructionBaselineTokens: 100, instructionDeltaTokens: 0 })])
})

describe('初始化恢复边界', () => {
  it('已完成直接返回，整理中断等待确认；其他阶段调用恢复', async () => {
    for (const status of ['done', 'organize', 'backup', 'newInstruction'] as const) {
      const recoverInterruptedInitialization = vi.fn(async () => ok({ status: 'findAgent' as const }))
      const gateway = { getInitializationStatus: async () => ok({ status }), recoverInterruptedInitialization } as unknown as NativeGateway
      const result = await loadInitialization(gateway)
      expect(result.ok).toBe(true)
      expect(recoverInterruptedInitialization).toHaveBeenCalledTimes(status === 'done' || status === 'organize' ? 0 : 1)
    }
  })

  it('阶段落盘失败阻止备份和后续写入', async () => {
    const createUserBackup = vi.fn()
    const gateway = {
      initializeAgeneatData: async () => ok(undefined),
      setInitializationStatus: async () => ({ ok: false as const, error: { code: 'operationFailed' as const, params: {} } }),
      createUserBackup,
    } as unknown as NativeGateway
    const onCompleted = vi.fn()
    const options = initializationOrganizeOptions({
      report: { agentId: 'claude', rootAvailable: true, resources: [], skippedPaths: [] },
      selectedKinds: [], sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway,
      onBackupCreated: vi.fn(), onCompleted,
    })
    options.onPrepareInstructions = async () => ok({ candidates: [{
      agentId: 'claude', originalPath: '.claude/CLAUDE.md', sourceType: 'main',
      checksum: 'hash', moduleFileName: 'main.md', resourceId: 'instruction/main',
    }] })
    const workflow = createOrganizeWorkflow(options)
    await workflow.prepareOrganize()
    expect(createUserBackup).not.toHaveBeenCalled()
    expect(onCompleted).not.toHaveBeenCalled()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, status: 'pending' })
    await workflow.startOrganize()
    expect(createUserBackup).not.toHaveBeenCalled()
    expect(onCompleted).not.toHaveBeenCalled()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, status: 'failed' })
  })

  it('Instruction 不应用只读规则', async () => {
    const prepareInstructions = vi.fn(async () => ok({ candidates: [] }))
    const gateway = {
      initializeAgeneatData: async () => ok(undefined),
      prepareInstructions,
    } as unknown as NativeGateway
    const options = initializationOrganizeOptions({
      report: {
        agentId: 'claude', rootAvailable: true, skippedPaths: [],
        resources: [{ kind: 'instruction', id: 'instruction:main', name: 'CLAUDE.md', type: 'main', importOrigin: null, fullLoadBytes: 1, fullLoadTokens: 1, sourcePath: '/home/test/.claude/CLAUDE.md', resolvedPath: '/home/test/.claude/CLAUDE.md' }],
      },
      selectedKinds: ['instruction'], sharedSkillsSelected: false,
      adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway,
      resourcePolicies: {
        builtIn: { topRules: [], globalRules: [], agentRules: [] },
        user: { rules: [{ agentId: 'claude', kind: 'instruction', import: true, access: 'readOnly' }] },
      },
      onBackupCreated: vi.fn(), onCompleted: vi.fn(),
    })

    await options.onPrepareInstructions?.()
    expect(prepareInstructions).toHaveBeenCalled()
    expect(options.protectedResources).toEqual([])
  })
})

it('全缺目录允许直接完成，保存失败原样返回且不执行其他流程', async () => {
  const { completeMissingRootInitialization } = await import('./initialization-workflow')
  const complete = vi.fn(async () => ({ ok: true as const, value: undefined }))
  expect(await completeMissingRootInitialization([{ kind: 'configRootMissing' }], { completeInitialization: complete })).toEqual({ ok: true, value: undefined })
  expect(complete).toHaveBeenCalledTimes(1)
  const failure = { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
  expect(await completeMissingRootInitialization([{ kind: 'configRootMissing' }], { completeInitialization: async () => failure })).toEqual(failure)
  expect(await completeMissingRootInitialization([{ kind: 'configRootMissing' }], { completeInitialization: async () => { throw new Error('write failed') } })).toEqual(failure)
})

it('空列表或混合扫描状态不能使用缺目录完成入口', async () => {
  const { completeMissingRootInitialization } = await import('./initialization-workflow')
  const complete = vi.fn(async () => ({ ok: true as const, value: undefined }))
  expect((await completeMissingRootInitialization([], { completeInitialization: complete })).ok).toBe(false)
  expect((await completeMissingRootInitialization([{ kind: 'configRootMissing' }, { kind: 'preparing' }], { completeInitialization: complete })).ok).toBe(false)
  expect(complete).not.toHaveBeenCalled()
})


it('Finding 完成后自动保存；保存失败保留发现结果；取消后不保存', async () => {
  const failure = { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
  const saveAgentInstallations = vi.fn(async () => failure)
  const gateway = {
    setInitializationStatus: async () => ok(undefined),
    discoverAgents: async () => ok({ platform: 'macos', agents: [] }),
    saveAgentInstallations,
  } as unknown as NativeGateway
  const result = await discoverInitializationAgents(gateway, createAdapterRegistry())
  expect(result).toMatchObject({ kind: 'discovery', result: { ok: true }, saveError: failure.error })
  expect(saveAgentInstallations).toHaveBeenCalledTimes(1)
  await discoverInitializationAgents(gateway, createAdapterRegistry(), undefined, () => true)
  expect(saveAgentInstallations).toHaveBeenCalledTimes(1)
})
