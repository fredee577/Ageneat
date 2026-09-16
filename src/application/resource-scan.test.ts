import { describe, expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { scanUserResourceStage } from './resource-scan'
import type { NativeGateway } from './ports/native-gateway'

describe('scanUserResourceStage', () => {
  it('scans Claude instruction imports in a follow-up request before interpreting the stage', async () => {
    const requests: Array<{ exactFilePaths?: string[], relativePaths: string[] }> = []
    const gateway: NativeGateway = {
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async (request) => {
        requests.push(request)
        return {
          ok: true,
          value: {
            rootAvailable: true,
            files: [
              ...request.relativePaths.flatMap((path) => (
                path === '.claude/CLAUDE.md'
                  ? [file('/Users/example/.claude/CLAUDE.md', '@additional.md')]
                  : []
              )),
              ...(request.exactFilePaths?.flatMap((path) => (
                path === '/Users/example/.claude/additional.md'
                  ? [file('/Users/example/.claude/additional.md', '# Additional instruction')]
                  : []
              )) ?? []),
            ],
            skippedPaths: [],
          },
        }
      },
    }

    const result = await scanUserResourceStage('claudeCli', 'instruction', createAdapterRegistry(), gateway)

    expect(result).toEqual(expect.objectContaining({ ok: true }))
    if (!result.ok) return
    expect(requests).toEqual([
      { agentId: 'claudeCli', relativePaths: ['.claude/CLAUDE.md', '.claude/rules'] },
      { agentId: 'claudeCli', exactFilePaths: ['/Users/example/.claude/additional.md'], relativePaths: [] },
    ])
    expect(result.value.resources.map((resource) => resource.name)).toEqual(['CLAUDE.md', 'additional.md'])
  })

  it('保留缺少 Claude 根目录的正常空扫描状态', async () => {
    const gateway: NativeGateway = {
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({
        ok: true,
        value: { rootAvailable: false, files: [], skippedPaths: [] },
      }),
    }

    const result = await scanUserResourceStage('claudeCli', 'skill', createAdapterRegistry(), gateway)

    expect(result).toEqual({
      ok: true,
      value: {
        agentId: 'claudeCli',
        rootAvailable: false,
        resources: [],
        skippedPaths: [],
        symlinkPaths: [],
      },
    })
  })

  it('根目录存在但没有可收录资源时返回零资源结果', async () => {
    const gateway: NativeGateway = {
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async () => ({
        ok: true,
        value: { rootAvailable: true, files: [], skippedPaths: [] },
      }),
    }

    const result = await scanUserResourceStage('claudeCli', 'skill', createAdapterRegistry(), gateway)

    expect(result).toEqual({
      ok: true,
      value: {
        agentId: 'claudeCli',
        rootAvailable: true,
        resources: [],
        skippedPaths: [],
        symlinkPaths: [],
      },
    })
  })
})

function file(sourcePath: string, content: string) {
  return {
    content,
    resolvedPath: sourcePath,
    sizeBytes: new TextEncoder().encode(content).byteLength,
    sourcePath,
  }
}
