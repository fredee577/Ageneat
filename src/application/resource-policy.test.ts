import { describe, expect, it } from 'vitest'
import {
  filterOrganizeDisabledReport,
  filterScanDisabledReport,
  parseBuiltInResourcePolicy,
  parseUserResourcePolicy,
  resolveResourcePolicy,
} from './resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'

const emptyPolicies: ResourcePolicies = {
  builtIn: { topRules: [], globalRules: [], agentRules: [] },
  user: { rules: [] },
}

describe('资源维护策略', () => {
  it('用户类别规则覆盖所有系统规则，系统规则按固定范围解析', () => {
    const policies: ResourcePolicies = {
      builtIn: {
        topRules: [{ agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:computer-use', scan: false, organize: false }],
        agentRules: [
          { agentId: 'codexCli', kind: 'mcp', scan: false, organize: false },
          { agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:editable', scan: true, organize: true },
        ],
        globalRules: [
          { kind: 'mcp', scan: true, organize: true },
          { kind: 'mcp', resourceId: 'mcp:shared', scan: true, organize: true },
        ],
      },
      user: { rules: [{ agentId: 'codexCli', kind: 'mcp', scan: true }] },
    }

    expect(resolveResourcePolicy({ agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:computer-use' }, policies)).toEqual({ scan: true, organize: false })
    expect(resolveResourcePolicy({ agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:editable' }, { ...policies, user: { rules: [] } })).toEqual({ scan: true, organize: true })
    expect(resolveResourcePolicy({ agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:shared' }, { ...policies, user: { rules: [] } })).toEqual({ scan: false, organize: false })
    expect(resolveResourcePolicy({ agentId: 'claudeCli', kind: 'mcp', resourceId: 'mcp:shared' }, policies)).toEqual({ scan: true, organize: true })
  })

  it('内置策略按分组校验唯一选择器，用户策略仅接受 Agent 类别规则', () => {
    expect(parseBuiltInResourcePolicy({
      schemaVersion: 1,
      topRules: [
        { agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:computer-use', scan: false },
        { agentId: 'codexCli', kind: 'mcp', scan: false },
      ],
      globalRules: [
        { kind: 'skill', organize: false },
        { kind: 'skill', organize: true },
        { kind: 'skill', resourceId: 'skill/code-review', organize: true },
        { agentId: 'codexCli', kind: 'skill', scan: false },
      ],
      agentRules: [
        { agentId: 'codexCli', kind: 'skill', scan: false },
        { agentId: 'codexCli', kind: 'skill', scan: true },
        { agentId: 'codexCli', kind: 'skill', resourceId: 'skill/code-review', scan: true },
      ],
    })).toEqual({
      topRules: [{ agentId: 'codexCli', kind: 'mcp', resourceId: 'mcp:computer-use', scan: false }],
      globalRules: [
        { kind: 'skill', organize: false },
        { kind: 'skill', resourceId: 'skill/code-review', organize: true },
      ],
      agentRules: [
        { agentId: 'codexCli', kind: 'skill', scan: false },
        { agentId: 'codexCli', kind: 'skill', resourceId: 'skill/code-review', scan: true },
      ],
    })

    expect(parseUserResourcePolicy({
      schemaVersion: 1,
      rules: [
        { agentId: 'codexCli', kind: 'skill', organize: false },
        { agentId: 'codexCli', kind: 'skill', organize: true },
        { agentId: 'codexCli', kind: 'skill', resourceId: 'skill/code-review', organize: true },
        { kind: 'skill', organize: false },
      ],
    })).toEqual({ rules: [{ agentId: 'codexCli', kind: 'skill', organize: false }] })
  })

  it('扫描与整理按字段独立过滤资源', () => {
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
      builtIn: {
        ...emptyPolicies.builtIn,
        agentRules: [
          { agentId: 'claudeCli', kind: 'instruction', scan: false },
          { agentId: 'claudeCli', kind: 'mcp', resourceId: 'mcp:demo', organize: false },
        ],
      },
    }

    expect(filterScanDisabledReport(report, policies).resources.map((resource) => resource.id)).toEqual(['mcp:demo'])
    expect(filterOrganizeDisabledReport(report, policies).resources.map((resource) => resource.id)).toEqual(['instruction:main'])
  })
})
