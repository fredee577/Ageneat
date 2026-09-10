import { describe, expect, it } from 'vitest'
import { restoreBackup } from './restore-backup'
import type { NativeGateway } from './ports/native-gateway'

describe('restoreBackup', () => {
  it('将指定 backupId 交给独立的 Native 恢复能力', async () => {
    let requestedBackupId = ''
    const gateway: NativeGateway = {
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async ({ backupId }) => {
        requestedBackupId = backupId
        return { ok: true, value: { backupId, restoredEntryCount: 2 } }
      },
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { claudeRootAvailable: true, files: [], skippedPaths: [] } }),
    }

    await expect(restoreBackup('20260909-120000Z', gateway)).resolves.toEqual({
      ok: true,
      value: { backupId: '20260909-120000Z', restoredEntryCount: 2 },
    })
    expect(requestedBackupId).toBe('20260909-120000Z')
  })
})
