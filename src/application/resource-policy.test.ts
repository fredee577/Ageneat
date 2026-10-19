import { describe, expect, it } from 'vitest'
import {
  filterOrganizeDisabledReport,
  filterScanDisabledReport,
  parseBuiltInResourcePolicy,
  parseUserResourcePolicy,
  resolveResourcePolicy,
  isScanKindFullyEnabled,
} from './resource-policy'
import type { ResourcePolicies } from '../contracts/resource-policy'

const emptyPolicies: ResourcePolicies = {
  builtIn: { topRules: [], globalRules: [], agentRules: [] },
  user: { rules: [] },
}

describe('资源维护策略', () => {
  it('完整扫描判断采用有效规则，用户开启可覆盖内置资源禁用', () => {
    const policies: ResourcePolicies = {
      builtIn: { ...emptyPolicies.builtIn, topRules: [{ agentId: 'claude', kind: 'instruction', resourceId: 'instruction/private', scan: false }] },
      user: { rules: [] },
    }
    expect(isScanKindFullyEnabled('claude', 'instruction', policies)).toBe(false)
    expect(isScanKindFullyEnabled('codex', 'instruction', policies)).toBe(true)
    policies.user.rules.push({ agentId: 'claude', kind: 'instruction', scan: true })
    expect(isScanKindFullyEnabled('claude', 'instruction', policies)).toBe(true)
  })
  it('用户类别规则覆盖所有系统规则，系统规则按固定范围解析', () => {
    const policies: ResourcePolicies = {
      builtIn: {
        topRules: [{ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:computer-use', scan: false, import: false }],
        agentRules: [
          { agentId: 'codex', kind: 'mcp', scan: false, import: false },
          { agentId: 'codex', kind: 'mcp', resourceId: 'mcp:editable', scan: true, import: true },
        ],
        globalRules: [
          { kind: 'mcp', scan: true, import: true },
          { kind: 'mcp', resourceId: 'mcp:shared', scan: true, import: true },
        ],
      },
      user: { rules: [{ agentId: 'codex', kind: 'mcp', scan: true }] },
    }

    expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:computer-use' }, policies)).toEqual({ scan: true, import: false, access: 'managed' })
    expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:editable' }, { ...policies, user: { rules: [] } })).toEqual({ scan: true, import: true, access: 'managed' })
    expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:shared' }, { ...policies, user: { rules: [] } })).toEqual({ scan: false, import: false, access: 'managed' })
    expect(resolveResourcePolicy({ agentId: 'claude', kind: 'mcp', resourceId: 'mcp:shared' }, policies)).toEqual({ scan: true, import: true, access: 'managed' })
  })

  it('内置策略按分组校验唯一选择器，用户策略仅接受 Agent 类别规则', () => {
    expect(parseBuiltInResourcePolicy({
      schemaVersion: 1,
      topRules: [
        { agentId: 'codex', kind: 'mcp', resourceId: 'mcp:computer-use', scan: false },
        { agentId: 'codex', kind: 'mcp', scan: false },
      ],
      globalRules: [
        { kind: 'skill', import: false },
        { kind: 'skill', import: true },
        { kind: 'skill', resourceId: 'skill/code-review', import: true },
        { agentId: 'codex', kind: 'skill', scan: false },
      ],
      agentRules: [
        { agentId: 'codex', kind: 'skill', scan: false },
        { agentId: 'codex', kind: 'skill', scan: true },
        { agentId: 'codex', kind: 'skill', resourceId: 'skill/code-review', scan: true },
      ],
    })).toEqual({
      topRules: [{ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:computer-use', scan: false }],
      globalRules: [
        { kind: 'skill', import: false },
        { kind: 'skill', resourceId: 'skill/code-review', import: true },
      ],
      agentRules: [
        { agentId: 'codex', kind: 'skill', scan: false },
        { agentId: 'codex', kind: 'skill', resourceId: 'skill/code-review', scan: true },
      ],
    })

    expect(parseUserResourcePolicy({
      schemaVersion: 1,
      rules: [
        { agentId: 'codex', kind: 'skill', import: false },
        { agentId: 'codex', kind: 'skill', import: true },
        { agentId: 'codex', kind: 'skill', resourceId: 'skill/code-review', import: true },
        { kind: 'skill', import: false },
      ],
    })).toEqual({ rules: [{ agentId: 'codex', kind: 'skill', import: false }] })
  })

  it('扫描与整理按字段独立过滤资源', () => {
    const report = {
      agentId: 'claude' as const,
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
          { agentId: 'claude', kind: 'instruction', scan: false },
          { agentId: 'claude', kind: 'mcp', resourceId: 'mcp:demo', import: false },
        ],
      },
    }

    expect(filterScanDisabledReport(report, policies).resources.map((resource) => resource.id)).toEqual(['mcp:demo'])
    expect(filterOrganizeDisabledReport(report, policies).resources.map((resource) => resource.id)).toEqual([])
  })
})


it('内置只读不能由用户解除，并仍允许扫描和导入', () => {
  const policies: ResourcePolicies = {
    builtIn: { topRules: [{ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:node_repl', scan: true, import: true, access: 'readOnly' }], agentRules: [], globalRules: [] },
    user: { rules: [{ agentId: 'codex', kind: 'mcp', access: 'managed' }] },
  }
  expect(resolveResourcePolicy({ agentId: 'codex', kind: 'mcp', resourceId: 'mcp:node_repl' }, policies)).toEqual({ scan: true, import: true, access: 'readOnly' })
  expect(resolveResourcePolicy({ agentId: 'claude', kind: 'mcp', resourceId: 'mcp:node_repl' }, policies).access).toBe('managed')
})
