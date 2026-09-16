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
    const workflow = createOrganizeWorkflow(initializationOrganizeOptions({
      report: { agentId: 'claudeCli', rootAvailable: true, resources: [], skippedPaths: [] },
      selectedKinds: [], sharedSkillsSelected: false, adapters: createAdapterRegistry(), sources: createResourceSourceRegistry(), gateway,
      onBackupCreated: vi.fn(), onCompleted,
    }))
    await workflow.start()
    expect(createUserBackup).not.toHaveBeenCalled()
    expect(onCompleted).not.toHaveBeenCalled()
    expect(workflow.getSnapshot()).toMatchObject({ completed: false, status: 'failed' })
  })
})
