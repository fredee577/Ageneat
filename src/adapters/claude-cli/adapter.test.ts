import { describe, expect, it } from 'vitest'
import type { ScanInstruction } from '../../contracts/scan-result'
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
      rootAvailable: true,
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
      rootAvailable: true,
      skippedPaths: [],
    })).toEqual({ agentId: 'claudeCli', relativePaths: ['.claude/plugins/cache/marketplace/superpowers/1.0'] })

    expect(report.resources).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'instruction', name: 'CLAUDE.md', type: 'main', fullLoadTokens: expect.any(Number) }),
      expect.objectContaining({ kind: 'skill', name: 'example-skill', description: 'A useful skill', extraFileCount: 1 }),
      expect.objectContaining({ kind: 'mcp', name: 'github', description: 'GitHub access', transport: 'stdio' }),
      expect.objectContaining({ kind: 'plugin', id: 'plugin:superpowers@marketplace', name: 'superpowers', enabled: true, skillCount: 2, agentCount: 1, hookFileCount: 1, mcpCount: 2, version: '1.0' }),
      expect.objectContaining({ kind: 'apiKey', name: 'ANTHROPIC_AUTH_TOKEN', apiKey: 'sk-test-12345678', baseUrl: 'https://gateway.example.com/v1' }),
    ]))
    expect(report.resources.find((resource) => resource.kind === 'mcp')).not.toHaveProperty('fullLoadTokens')
    expect(report.resources.find((resource) => resource.kind === 'plugin')).not.toHaveProperty('fullLoadTokens')
    expect(report.resources.filter((resource) => resource.kind === 'plugin')).toHaveLength(1)
  })

  it('仅索引主 CLAUDE.md 的一级 @ 引用，并允许精确读取根目录外文件', () => {
    const adapter = new ClaudeCliAdapter()
    const files = [
      file('/Users/example/.claude/CLAUDE.md', '@additional.md\n@/tmp/outside.md'),
      file('/Users/example/.claude/rules/style.md', '# Style rules'),
      file('/Users/example/.claude/additional.md', '@nested.md'),
      file('/tmp/outside.md', '# Outside instruction'),
      file('/Users/example/.claude/nested.md', '# Nested instruction'),
    ]

    expect(adapter.createFollowUpUserScanRequest('instruction', { rootAvailable: true, files: [files[0]], skippedPaths: [] })).toEqual({
      agentId: 'claudeCli',
      exactFilePaths: ['/Users/example/.claude/additional.md', '/tmp/outside.md'],
      relativePaths: [],
    })

    const report = adapter.interpretUserScan('instruction', { rootAvailable: true, files, skippedPaths: [] })
    expect(report.resources.map((resource) => resource.name)).toEqual(['CLAUDE.md', 'style.md', 'additional.md', 'outside.md'])
    expect(report.resources
      .filter((resource) => resource.kind === 'instruction')
      .map((resource) => resource.type))
      .toEqual(['main', 'rule', 'included', 'included'])
    expect(report.resources
      .filter((resource) => resource.kind === 'instruction')
      .map((resource) => resource.importOrigin))
      .toEqual([null, null, 'claudeMdReference', 'claudeMdReference'])
  })

  it('将无 manifest 但含合法组件的安装登记识别为 Plugin，并按稳定标识去重缓存版本', () => {
    const adapter = new ClaudeCliAdapter()
    const report = adapter.interpretUserScan('plugin', {
      rootAvailable: true,
      files: [
        file('/Users/example/.claude/settings.json', JSON.stringify({ enabledPlugins: { 'session-report@official': true } })),
        file('/Users/example/.claude/plugins/installed_plugins.json', JSON.stringify({
          plugins: {
            'session-report@official': [
              { scope: 'user', version: 'abc123', installPath: '/Users/example/.claude/plugins/cache/official/session-report/abc123' },
              { scope: 'user', version: 'def456', installPath: '/Users/example/.claude/plugins/cache/official/session-report/def456' },
            ],
            'stale@official': [{ scope: 'user', version: 'abc123', installPath: '/Users/example/.claude/plugins/cache/official/stale/abc123' }],
          },
        })),
        file('/Users/example/.claude/plugins/cache/official/session-report/abc123/skills/session-report/SKILL.md', '# Session report'),
        file('/Users/example/.claude/plugins/cache/official/session-report/def456/skills/session-report/SKILL.md', '# Session report'),
      ],
      skippedPaths: [],
    })

    expect(report.resources).toEqual([
      expect.objectContaining({
        kind: 'plugin',
        id: 'plugin:session-report@official',
        name: 'session-report',
        enabled: true,
        skillCount: 1,
        sourcePath: '/Users/example/.claude/plugins/cache/official/session-report/abc123',
        version: 'abc123',
      }),
    ])
  })

  it('不会扫描 @ 目标目录，且仍拒绝 Claude 插件目录外的安装路径', () => {
    const adapter = new ClaudeCliAdapter()
    const instruction = file('/Users/example/.claude/CLAUDE.md', '@~/Documents')
    const pluginConfigFiles = [
      file('/Users/example/.claude/settings.json', '{}'),
      file('/Users/example/.claude/plugins/installed_plugins.json', JSON.stringify({
        plugins: {
          'unsafe@marketplace': [{
            scope: 'user',
            installPath: '/Users/example/Documents/unsafe-plugin',
          }],
        },
      })),
    ]

    expect(adapter.createFollowUpUserScanRequest('instruction', { rootAvailable: true, files: [instruction], skippedPaths: [] })).toEqual({
      agentId: 'claudeCli',
      exactFilePaths: ['/Users/example/Documents'],
      relativePaths: [],
    })
    expect(adapter.createFollowUpUserScanRequest('plugin', { rootAvailable: true, files: pluginConfigFiles, skippedPaths: [] })).toBeNull()
  })

  it('不递归解析被引用文件中的 @', () => {
    const adapter = new ClaudeCliAdapter()
    const files = [file('/Users/example/.claude/CLAUDE.md', '@import-1.md')]
    for (let depth = 1; depth <= 6; depth += 1) {
      files.push(file(
        `/Users/example/.claude/import-${depth}.md`,
        depth === 6 ? '# Beyond the limit' : `@import-${depth + 1}.md`,
      ))
    }

    const report = adapter.interpretUserScan('instruction', { rootAvailable: true, files, skippedPaths: [] })
    expect(report.resources.map((resource) => resource.name)).toEqual([
      'CLAUDE.md',
      'import-1.md',
    ])
  })

  it('根据软链接元数据生成安全的用户级 Skill 备份计划', () => {
    const adapter = new ClaudeCliAdapter()
    const plan = adapter.createUserBackupPlan({
      agentId: 'claudeCli',
      rootAvailable: true,
      skippedPaths: [],
      symlinkPaths: ['/Users/example/.claude/skills/external-skill'],
      resources: [
        { ...instruction('/Users/example/.claude/CLAUDE.md', 'main'), type: 'main' },
        { ...instruction('/Users/example/.claude/rules/style.md', 'rule'), type: 'rule' },
        skill('/Users/example/.claude/skills/example-skill'),
        skill('/Users/example/.claude/skills/external-skill'),
        plugin('/Users/example/.claude/settings.json'),
        mcp('/Users/example/.claude.json'),
      ],
    }, ['instruction', 'skill', 'plugin', 'mcp', 'apiKey'])

    expect(plan).toEqual({
      agentId: 'claudeCli',
      entries: [
        { modules: ['mcp'], originalPath: '.claude.json', plannedOperation: 'modify' },
        { modules: ['instruction'], originalPath: '.claude/CLAUDE.md', plannedOperation: 'remove' },
        { modules: ['instruction'], originalPath: '.claude/rules/style.md', plannedOperation: 'remove' },
        { modules: ['plugin'], originalPath: '.claude/settings.json', plannedOperation: 'modify' },
        { modules: ['skill'], originalPath: '.claude/skills/example-skill', plannedOperation: 'move' },
        { expectedEntryType: 'symlink', modules: ['skill'], originalPath: '.claude/skills/external-skill', plannedOperation: 'remove' },
      ],
    })
  })

  it('将悬空的用户级 Skill 软链接作为不可用资源返回', () => {
    const adapter = new ClaudeCliAdapter()

    const report = adapter.interpretUserScan('skill', {
      danglingLinks: [{
        sourcePath: '/Users/example/.claude/skills/missing-skill',
        targetPath: '../../.agents/skills/missing-skill',
      }],
      files: [],
      rootAvailable: true,
      skippedPaths: [],
    })

    expect(report.resources).toEqual([expect.objectContaining({
      description: null,
      kind: 'skill',
      linkStatus: 'unavailable',
      name: 'missing-skill',
      resolvedPath: '/Users/example/.claude/skills/missing-skill',
      sourcePath: '/Users/example/.claude/skills/missing-skill',
    })])
  })

  it('仅将 Claude 根目录内的 Instruction 与一级引用转换为整理请求', () => {
    const adapter = new ClaudeCliAdapter()
    const request = adapter.createInstructionOrganizePreparationRequest({
      agentId: 'claudeCli',
      rootAvailable: true,
      skippedPaths: [],
      resources: [
        instruction('/Users/example/.claude/CLAUDE.md', 'main'),
        instruction('/Users/example/.claude/rules/style.md', 'rule'),
        instruction('/Users/example/.claude/additional.md', 'included'),
        instruction('/tmp/outside.md', 'included'),
      ],
    })

    expect(request).toEqual({
      agentId: 'claudeCli',
      sources: [
        { originalPath: '.claude/additional.md', sourceType: 'included', moduleFileName: 'claude-cli-included-additional.md', removeSource: false, description: '从 Claude Code 迁移的用户级 Instruction' },
        { originalPath: '.claude/CLAUDE.md', sourceType: 'main', moduleFileName: 'claude-cli-main-CLAUDE.md', removeSource: true, description: '从 Claude Code 迁移的用户级 Instruction' },
        { originalPath: '.claude/rules/style.md', sourceType: 'rule', moduleFileName: 'claude-cli-rule-style.md', removeSource: true, description: '从 Claude Code 迁移的用户级 Instruction' },
      ],
    })
  })

  it('保留空主文件的扫描结果，但不将其纳入备份或整理请求', () => {
    const adapter = new ClaudeCliAdapter()
    const report = {
      agentId: 'claudeCli' as const,
      rootAvailable: true,
      skippedPaths: [],
      resources: [{
        ...instruction('/Users/example/.claude/CLAUDE.md', 'main'),
        fullLoadBytes: 0,
        fullLoadTokens: 0,
      }],
    }

    expect(adapter.createUserBackupPlan(report, ['instruction']).entries).toEqual([])
    expect(adapter.createInstructionOrganizePreparationRequest(report).sources).toEqual([])
  })
})

function instruction(sourcePath: string, type: 'main' | 'rule' | 'included'): ScanInstruction {
  return {
    fullLoadBytes: 1,
    fullLoadTokens: 1,
    id: `instruction:${sourcePath}`,
    importOrigin: type === 'included' ? 'claudeMdReference' as const : null,
    kind: 'instruction' as const,
    name: 'instruction',
    resolvedPath: sourcePath,
    sourcePath,
    type,
  }
}

function skill(sourcePath: string) {
  return {
    description: null,
    extraFileBytes: 0,
    extraFileCount: 0,
    fullLoadBytes: 1,
    fullLoadTokens: 1,
    id: `skill:${sourcePath}`,
    kind: 'skill' as const,
    name: 'example-skill',
    preloadBytes: 1,
    preloadTokens: 1,
    resolvedPath: sourcePath,
    sourcePath,
  }
}

function plugin(sourcePath: string) {
  return {
    agentCount: 0,
    description: null,
    enabled: true,
    hookFileCount: 0,
    id: 'plugin:example',
    kind: 'plugin' as const,
    marketplace: 'example',
    mcpCount: 0,
    name: 'example',
    resolvedPath: sourcePath,
    scope: 'user',
    skillCount: 0,
    sourcePath,
    version: null,
  }
}

function mcp(sourcePath: string) {
  return {
    description: null,
    id: 'mcp:example',
    kind: 'mcp' as const,
    name: 'example',
    resolvedPath: sourcePath,
    sourcePath,
    transport: 'stdio' as const,
  }
}

function file(sourcePath: string, content: string) {
  return {
    content,
    resolvedPath: sourcePath,
    sizeBytes: new TextEncoder().encode(content).byteLength,
    sourcePath,
  }
}
