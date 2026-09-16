import { describe, expect, it } from 'vitest'
import { createResourceSourceRegistry } from '../app/resource-source-registry'
import { scanSharedSkills } from './shared-skill-scan'
import type { NativeGateway } from './ports/native-gateway'

describe('scanSharedSkills', () => {
  it('通过独立 Native 通道扫描共享 Skill 来源', async () => {
    const requests: unknown[] = []
    const gateway: NativeGateway = {
      createUserBackup: async () => ({ ok: true, value: { agentBackups: [], agentIds: [], backupId: 'test', backupPath: '', entries: [] } }),
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      initializeAgeneatData: async () => ({ ok: true, value: undefined }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      organizeInstructions: async () => ({ ok: true, value: { modules: [] } }),
      restoreBackup: async () => ({ ok: true, value: { backupId: 'test', restoredEntryCount: 0 } }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanSharedSkills: async (request) => {
        requests.push(request)
        return {
          ok: true,
          value: {
            agentsRootAvailable: true,
            files: [file('/Users/example/.agents/skills/review/SKILL.md', '# Review')],
            skippedPaths: [],
          },
        }
      },
      scanUserResources: async () => ({ ok: true, value: { rootAvailable: true, files: [], skippedPaths: [] } }),
    }

    const result = await scanSharedSkills(createResourceSourceRegistry(), gateway)

    expect(requests).toEqual([{ agentId: 'agentsSharedSkills', relativePaths: ['.agents/skills'] }])
    expect(result).toEqual(expect.objectContaining({ ok: true }))
    if (result.ok) expect(result.value.resources.map((resource) => resource.name)).toEqual(['review'])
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
