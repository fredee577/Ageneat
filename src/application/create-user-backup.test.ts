import { describe, expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import { createOrganizeBackup, createUserBackup } from './create-user-backup'
import type { NativeGateway } from './ports/native-gateway'

describe('createUserBackup', () => {
  it('在创建备份前初始化 Ageneat 数据目录', async () => {
    const calls: string[] = []
    const gateway: NativeGateway = {
      initializeAgeneatData: async () => {
        calls.push('initialize')
        return { ok: true, value: undefined }
      },
      createUserBackup: async () => {
        calls.push('backup')
        return { ok: true, value: { agentBackups: [], agentIds: ['claude'], backupId: 'test', backupPath: '', entries: [] } }
      },
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { rootAvailable: true, files: [], skippedPaths: [] } }),
    }

    const result = await createUserBackup('claude', {
      agentId: 'claude',
      rootAvailable: true,
      resources: [],
      skippedPaths: [],
    }, [], createAdapterRegistry(), gateway)

    expect(result).toEqual(expect.objectContaining({ ok: true }))
    expect(calls).toEqual(['initialize', 'backup'])
  })

  it('初始化失败时不创建备份', async () => {
    let backupCreated = false
    const gateway: NativeGateway = {
      initializeAgeneatData: async () => ({ ok: false, error: { code: 'operationFailed', params: {} } }),
      createUserBackup: async () => {
        backupCreated = true
        return { ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }
      },
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { rootAvailable: true, files: [], skippedPaths: [] } }),
    }

    await expect(createUserBackup('claude', {
      agentId: 'claude',
      rootAvailable: true,
      resources: [],
      skippedPaths: [],
    }, [], createAdapterRegistry(), gateway)).resolves.toEqual({
      ok: false,
      error: { code: 'operationFailed', params: {} },
    })
    expect(backupCreated).toBe(false)
  })

  it('将共享 Skill 来源作为特殊 agentId 纳入同一次备份', async () => {
    let plans: unknown
    const gateway: NativeGateway = {
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      createUserBackup: async (request) => {
        plans = request.plans
        return { ok: true, value: { agentBackups: [], agentIds: ['claude', 'agentsSharedSkills'], backupId: 'test', backupPath: '', entries: [] } }
      },
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { rootAvailable: true, files: [], skippedPaths: [] } }),
    }

    await createOrganizeBackup(
      { agentId: 'claude', rootAvailable: true, resources: [], skippedPaths: [] },
      [],
      createAdapterRegistry(),
      createResourceSourceRegistry(),
      gateway,
      'move',
      ['.agents/skills/review'],
      undefined,
      {
        agentsRootAvailable: true,
        resources: [{
          description: null,
          extraFileBytes: 0,
          extraFileCount: 0,
          fullLoadBytes: 1,
          fullLoadTokens: 1,
          id: 'shared-skill:review',
          kind: 'skill',
          name: 'review',
          preloadBytes: 1,
          preloadTokens: 1,
          resolvedPath: '/Users/example/.agents/skills/review',
          sourcePath: '/Users/example/.agents/skills/review',
        }],
        skippedPaths: [],
        sourceId: 'agentsSharedSkills',
        symlinkPaths: [],
      },
    )

    expect(plans).toEqual([
      { agentId: 'claude', entries: [] },
      { agentId: 'agentsSharedSkills', entries: [{ modules: ['skill'], originalPath: '.agents/skills/review', plannedOperation: 'move' }] },
    ])
  })
})
