import { describe, expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { findInstalledAgents } from './find-installed-agents'
import type { NativeGateway } from './ports/native-gateway'

describe('findInstalledAgents', () => {
  it('maps installed agents and marks only registered adapters as supported', async () => {
    const gateway: NativeGateway = {
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      discoverAgents: async () => ({
        ok: true,
        value: {
          platform: 'macos',
          agents: [
            { agentId: 'claudeCli', installed: true, executablePath: '/usr/local/bin/claude' },
            { agentId: 'codexCli', installed: true, executablePath: '/usr/local/bin/codex' },
          ],
        },
      }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { claudeRootAvailable: true, files: [], skippedPaths: [] } }),
    }

    const result = await findInstalledAgents(gateway, createAdapterRegistry())

    expect(result).toEqual({
      ok: true,
      value: [
        { agentId: 'claudeCli', installed: true, executablePath: '/usr/local/bin/claude', supported: true },
        { agentId: 'codexCli', installed: true, executablePath: '/usr/local/bin/codex', supported: false },
        { agentId: 'piAgent', installed: false, executablePath: null, supported: false },
        { agentId: 'hermesAgent', installed: false, executablePath: null, supported: false },
      ],
    })
  })

  it('preserves gateway failures for the UI to translate', async () => {
    const gateway: NativeGateway = {
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      discoverAgents: async () => ({ ok: false, error: { code: 'scanFailed', params: {} } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { claudeRootAvailable: true, files: [], skippedPaths: [] } }),
    }

    await expect(findInstalledAgents(gateway, createAdapterRegistry())).resolves.toEqual({
      ok: false,
      error: { code: 'scanFailed', params: {} },
    })
  })
})
