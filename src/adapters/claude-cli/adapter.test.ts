import { describe, expect, it } from 'vitest'
import { ClaudeCliAdapter } from './adapter'

describe('ClaudeCliAdapter', () => {
  it('creates user-level skill, MCP, plugin and instruction details without MCP or plugin token fields', () => {
    const adapter = new ClaudeCliAdapter()
    const scanResult = {
      files: [
        file('/Users/example/.claude/CLAUDE.md', '# User instruction'),
        file('/Users/example/.claude/skills/example-skill/SKILL.md', '---\ndescription: A useful skill\n---\n# Full skill'),
        file('/Users/example/.claude/skills/example-skill/assets/template.md', 'template'),
        file('/Users/example/.claude.json', JSON.stringify({
          mcpServers: { github: { command: 'npx', description: 'GitHub access' } },
        })),
        file('/Users/example/.claude/settings.json', JSON.stringify({
          enabledPlugins: { 'superpowers@marketplace': true },
          env: {
            ANTHROPIC_AUTH_TOKEN: 'sk-test-12345678',
            ANTHROPIC_BASE_URL: 'https://gateway.example.com/v1',
          },
        })),
        file('/Users/example/.claude/plugins/installed_plugins.json', JSON.stringify({
          plugins: {
            'superpowers@marketplace': [{
              scope: 'user',
              version: '1.0',
              installPath: '/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0',
            }],
          },
        })),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/.claude-plugin/plugin.json', JSON.stringify({
          name: 'superpowers', description: 'Useful automations', version: '1.0',
        })),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/skills/test/SKILL.md', '# Plugin skill'),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/commands/legacy.md', '# Legacy plugin command'),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/agents/reviewer.md', '# Plugin agent'),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/hooks/hooks.json', JSON.stringify({
          hooks: {
            SessionStart: [{
              matcher: 'startup',
              hooks: [{ type: 'command', command: 'start-plugin' }],
            }],
          },
        })),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/hooks/hooks-cursor.json', '{}'),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/.git/hooks/pre-commit.sample', '#!/bin/sh'),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/tests/hooks/test-session-start.sh', '#!/bin/sh'),
        file('/Users/example/.claude/plugins/cache/marketplace/superpowers/1.0/.mcp.json', JSON.stringify({
          mcpServers: {
            first: { type: 'http', url: 'https://first.example.com/mcp' },
            second: { command: 'npx', args: ['second-mcp'] },
          },
        })),
        file('/Users/example/.claude/plugins/marketplaces/marketplace/catalog/.claude-plugin/plugin.json', JSON.stringify({
          name: 'catalog-only', description: 'Must not be scanned', version: '1.0',
        })),
      ],
      skippedPaths: [],
    }
    const report = {
      resources: (['instruction', 'skill', 'mcp', 'plugin', 'apiKey'] as const)
        .flatMap((kind) => adapter.interpretUserScan(kind, scanResult).resources),
    }

    expect(adapter.createUserScanRequest('instruction').relativePaths).toEqual(['.claude/CLAUDE.md', '.claude/rules'])
    expect(adapter.createUserScanRequest('skill').relativePaths).toEqual(['.claude/skills'])
    expect(adapter.createFollowUpUserScanRequest('plugin', {
      files: scanResult.files.filter((item) => item.sourcePath.endsWith('settings.json') || item.sourcePath.endsWith('installed_plugins.json')),
      skippedPaths: [],
    })).toEqual({ relativePaths: ['.claude/plugins/cache/marketplace/superpowers/1.0'] })

    expect(report.resources).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'instruction', name: 'CLAUDE.md', type: 'main', fullLoadTokens: expect.any(Number) }),
      expect.objectContaining({ kind: 'skill', name: 'example-skill', description: 'A useful skill', extraFileCount: 1 }),
      expect.objectContaining({ kind: 'mcp', name: 'github', description: 'GitHub access', transport: 'stdio' }),
      expect.objectContaining({ kind: 'plugin', name: 'superpowers', enabled: true, skillCount: 2, agentCount: 1, hookFileCount: 1, mcpCount: 2 }),
      expect.objectContaining({ kind: 'apiKey', name: 'ANTHROPIC_AUTH_TOKEN', apiKey: 'sk-test-12345678', baseUrl: 'https://gateway.example.com/v1' }),
    ]))
    expect(report.resources.find((resource) => resource.kind === 'mcp')).not.toHaveProperty('fullLoadTokens')
    expect(report.resources.find((resource) => resource.kind === 'plugin')).not.toHaveProperty('fullLoadTokens')
    expect(report.resources.filter((resource) => resource.kind === 'plugin')).toHaveLength(1)
  })

  it('resolves Claude-specific @ imports relative to the containing file', () => {
    const adapter = new ClaudeCliAdapter()
    const files = [
      file('/Users/example/.claude/CLAUDE.md', '@additional.md\n@/tmp/outside.md'),
      file('/Users/example/.claude/rules/style.md', '# Style rules'),
      file('/Users/example/.claude/additional.md', '@nested.md'),
      file('/Users/example/.claude/nested.md', '# Nested instruction'),
    ]

    expect(adapter.createFollowUpUserScanRequest('instruction', { files: [files[0]], skippedPaths: [] })).toEqual({
      relativePaths: ['.claude/additional.md'],
    })

    const report = adapter.interpretUserScan('instruction', { files, skippedPaths: [] })
    expect(report.resources.map((resource) => resource.name)).toEqual(['CLAUDE.md', 'style.md', 'additional.md', 'nested.md'])
    expect(report.resources
      .filter((resource) => resource.kind === 'instruction')
      .map((resource) => resource.type))
      .toEqual(['main', 'rule', 'included', 'included'])
  })

  it('loads at most five recursive Claude instruction imports', () => {
    const adapter = new ClaudeCliAdapter()
    const files = [file('/Users/example/.claude/CLAUDE.md', '@import-1.md')]
    for (let depth = 1; depth <= 6; depth += 1) {
      files.push(file(
        `/Users/example/.claude/import-${depth}.md`,
        depth === 6 ? '# Beyond the limit' : `@import-${depth + 1}.md`,
      ))
    }

    const report = adapter.interpretUserScan('instruction', { files, skippedPaths: [] })
    expect(report.resources.map((resource) => resource.name)).toEqual([
      'CLAUDE.md',
      'import-1.md',
      'import-2.md',
      'import-3.md',
      'import-4.md',
      'import-5.md',
    ])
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
