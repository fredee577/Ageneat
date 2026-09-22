import { describe, expect, it } from 'vitest'
import {
  filterIgnoredScanReport,
  filterOrganizeProtectedReport,
  parseResourcePolicy,
  resolveResourcePolicy,
} from './resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'

const emptyPolicies: ResourcePolicies = { builtIn: { rules: [] }, user: { rules: [] } }

describe('资源维护策略', () => {
  it('用户规则按字段覆盖内置规则，并优先选择更具体的范围', () => {
    const policies: ResourcePolicies = {
      builtIn: {
        rules: [
          { agentId: 'codexCli', kind: 'plugin', resourceId: 'plugin:core', organizeProtected: true },
          { agentId: 'codexCli', kind: 'instruction', scanIgnore: true },
        ],
      },
      user: {
        rules: [
          { agentId: 'codexCli', kind: 'plugin', organizeProtected: false },
          { agentId: 'codexCli', kind: 'plugin', resourceId: 'plugin:core', organizeProtected: true },
          { agentId: 'codexCli', kind: 'instruction', scanIgnore: false },
        ],
      },
    }

    expect(resolveResourcePolicy({ agentId: 'codexCli', kind: 'plugin', resourceId: 'plugin:core' }, policies)).toEqual({ scanIgnore: false, organizeProtected: true })
    expect(resolveResourcePolicy({ agentId: 'codexCli', kind: 'plugin', resourceId: 'plugin:other' }, policies)).toEqual({ scanIgnore: false, organizeProtected: false })
    expect(resolveResourcePolicy({ agentId: 'codexCli', kind: 'instruction' }, policies)).toEqual({ scanIgnore: false, organizeProtected: false })
  })

  it('只接受合法且唯一的规则范围', () => {
    expect(parseResourcePolicy({
      schemaVersion: 1,
      rules: [
        { agentId: 'codexCli', kind: 'instruction', scanIgnore: true },
        { agentId: 'codexCli', kind: 'instruction', scanIgnore: false },
        { agentId: 'unknown', kind: 'skill', scanIgnore: true },
        { agentId: 'codexCli', resourceId: 'instruction:main', scanIgnore: true },
      ],
    })).toEqual({ rules: [{ agentId: 'codexCli', kind: 'instruction', scanIgnore: true }] })
  })

  it('忽略扫描与整理保护分别过滤报告，不改变其他资源', () => {
    const report = {
      agentId: 'claudeCli' as const,
      rootAvailable: true,
      skippedPaths: [],
      resources: [
        { kind: 'instruction' as const, id: 'instruction:main', name: 'CLAUDE.md', type: 'main' as const, importOrigin: null, fullLoadBytes: 1, fullLoadTokens: 1, sourcePath: '/home/.claude/CLAUDE.md', resolvedPath: '/home/.claude/CLAUDE.md' },
        { kind: 'mcp' as const, id: 'mcp:demo', name: 'demo', description: null, transport: 'stdio' as const, sourcePath: '/home/.claude.json', resolvedPath: '/home/.claude.json' },
      ],
    }
    const policies: ResourcePolicies = {
      ...emptyPolicies,
      user: { rules: [
        { agentId: 'claudeCli', kind: 'instruction', scanIgnore: true },
        { agentId: 'claudeCli', kind: 'mcp', resourceId: 'mcp:demo', organizeProtected: true },
      ] },
    }

    expect(filterIgnoredScanReport(report, policies).resources.map((resource) => resource.id)).toEqual(['mcp:demo'])
    expect(filterOrganizeProtectedReport(report, policies).resources.map((resource) => resource.id)).toEqual(['instruction:main'])
  })
})
