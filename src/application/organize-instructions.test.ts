import { describe, expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { organizeInstructions } from './organize-instructions'
import type { NativeGateway } from './ports/native-gateway'

describe('organizeInstructions', () => {
  it('将 Claude 扫描结果与已完成备份交给 Native 层迁移', async () => {
    let requestPath = ''
    const gateway: NativeGateway = {
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async (request) => {
        requestPath = request.sources[0]?.originalPath ?? ''
        return { ok: true, value: { modules: [] } }
      },
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({ ok: true, value: { claudeRootAvailable: true, files: [], skippedPaths: [] } }),
    }

    await expect(organizeInstructions({
      agentId: 'claudeCli',
      claudeRootAvailable: true,
      skippedPaths: [],
      resources: [{
        fullLoadBytes: 1,
        fullLoadTokens: 1,
        id: 'instruction:main',
        importOrigin: null,
        kind: 'instruction',
        name: 'CLAUDE.md',
        resolvedPath: '/Users/example/.claude/CLAUDE.md',
        sourcePath: '/Users/example/.claude/CLAUDE.md',
        type: 'main',
      }],
    }, {
      agentBackups: [],
      agentIds: ['claudeCli'],
      backupId: '20260909-120000Z',
      backupPath: '',
      entries: [],
    }, {
      candidates: [{
        checksum: 'sha256:test',
        moduleFileName: 'claude-cli-main-CLAUDE.md',
        originalPath: '.claude/CLAUDE.md',
        resourceId: 'instruction/claude-cli-main-CLAUDE',
        sourceType: 'main',
      }],
      conflicts: [],
    }, [], createAdapterRegistry(), gateway)).resolves.toEqual({ ok: true, value: { modules: [] } })

    expect(requestPath).toBe('.claude/CLAUDE.md')
  })
})
