import { describe, expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { scanUserResourceStage } from './resource-scan'
import type { NativeGateway } from './ports/native-gateway'

describe('scanUserResourceStage', () => {
  it('scans Claude instruction imports in a follow-up request before interpreting the stage', async () => {
    const requestedPaths: string[][] = []
    const gateway: NativeGateway = {
      discoverAgents: async () => ({ ok: true, value: { agents: [], platform: 'macos' } }),
      openLocalFile: async () => ({ ok: true, value: undefined }),
      revealLocalFile: async () => ({ ok: true, value: undefined }),
      scanUserResources: async (request) => {
        requestedPaths.push(request.relativePaths)
        return {
          ok: true,
          value: {
            files: request.relativePaths.flatMap((path) => {
              if (path === '.claude/CLAUDE.md') return [file('/Users/example/.claude/CLAUDE.md', '@additional.md')]
              if (path === '.claude/additional.md') return [file('/Users/example/.claude/additional.md', '# Additional instruction')]
              return []
            }),
            skippedPaths: [],
          },
        }
      },
    }

    const result = await scanUserResourceStage('claudeCli', 'instruction', createAdapterRegistry(), gateway)

    expect(result).toEqual(expect.objectContaining({ ok: true }))
    if (!result.ok) return
    expect(requestedPaths).toEqual([
      ['.claude/CLAUDE.md', '.claude/rules'],
      ['.claude/additional.md'],
    ])
    expect(result.value.resources.map((resource) => resource.name)).toEqual(['CLAUDE.md', 'additional.md'])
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
