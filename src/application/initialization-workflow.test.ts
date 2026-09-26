import { describe, expect, it, vi } from 'vitest'
import { loadInitialization, initializationOrganizeOptions } from './initialization-workflow'
import type { NativeGateway } from './ports/native-gateway'
import { createOrganizeWorkflow } from './organize-workflow'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'

const ok = <T>(value: T) => ({ ok: true as const, value })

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
      report: { agentId: 'claudeCli', rootAvailable: true, resources: [], skippedPaths: [] },
      selectedKinds: [], sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway,
      onBackupCreated: vi.fn(), onCompleted,
    })
    options.onPrepareInstructions = async () => ok({ candidates: [{
      agentId: 'claudeCli', originalPath: '.claude/CLAUDE.md', sourceType: 'main',
      checksum: 'hash', moduleFileName: 'main.md', resourceId: 'instruction/main',
    }] })
    const workflow = createOrganizeWorkflow(options)
    await workflow.start()
    expect(createUserBackup).not.toHaveBeenCalled()
    expect(onCompleted).not.toHaveBeenCalled()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, status: 'failed' })
  })

  it('organize 为 false 时仍展示资源，但不会进入整理预检候选', async () => {
    const prepareInstructions = vi.fn(async () => ok({ candidates: [] }))
    const gateway = {
      initializeAgeneatData: async () => ok(undefined),
      prepareInstructions,
    } as unknown as NativeGateway
    const options = initializationOrganizeOptions({
      report: {
        agentId: 'claudeCli', rootAvailable: true, skippedPaths: [],
        resources: [{ kind: 'instruction', id: 'instruction:main', name: 'CLAUDE.md', type: 'main', importOrigin: null, fullLoadBytes: 1, fullLoadTokens: 1, sourcePath: '/home/test/.claude/CLAUDE.md', resolvedPath: '/home/test/.claude/CLAUDE.md' }],
      },
      selectedKinds: ['instruction'], sharedSkillsSelected: false,
      adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway,
      resourcePolicies: {
        builtIn: { topRules: [], globalRules: [], agentRules: [] },
        user: { rules: [{ agentId: 'claudeCli', kind: 'instruction', organize: false }] },
      },
      onBackupCreated: vi.fn(), onCompleted: vi.fn(),
    })

    await options.onPrepareInstructions?.()
    expect(prepareInstructions).not.toHaveBeenCalled()
    expect(options.protectedResources).toEqual([{
      agentId: 'claudeCli',
      resource: expect.objectContaining({ id: 'instruction:main', kind: 'instruction' }),
    }])
  })
})
