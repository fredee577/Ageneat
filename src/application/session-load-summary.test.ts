import { describe, expect, it, vi } from 'vitest'
import { createBatchSessionLoadSummaries, refreshInstructionSummaries, hasConfirmedLoadReduction } from './session-load-summary'
import type { ScanReport } from '../contracts/scan-result'
import type { NativeGateway } from './ports/native-gateway'
import { createAdapterRegistry } from '../app/adapter-registry'

const adapters = createAdapterRegistry()
function report(agentId: 'claude' | 'codex' = 'claude', sizes = [1200, 2800]): ScanReport {
  return { agentId, rootAvailable: true, skippedPaths: [], resources: sizes.map((bytes, index) => ({
    kind: 'instruction', type: index ? 'rule' : 'main', id: String(index), name: index ? 'rule.md' : 'CLAUDE.md', importOrigin: null,
    fullLoadBytes: bytes, fullLoadTokens: 999, sourcePath: `/home/.${agentId}/${index ? 'rules/rule.md' : 'CLAUDE.md'}`, resolvedPath: `/home/.${agentId}/${index ? 'rules/rule.md' : 'CLAUDE.md'}`,
  })) }
}
function gateway(sizes: number[]) {
  return { scanUserResources: vi.fn(async () => ({ ok: true as const, value: {
    rootAvailable: true, skippedPaths: [], files: sizes.map((bytes, index) => ({
      sourcePath: `/home/.claude/${index ? 'rules/rule.md' : 'CLAUDE.md'}`, resolvedPath: `/home/.claude/${index ? 'rules/rule.md' : 'CLAUDE.md'}`,
      sizeBytes: bytes, content: 'a'.repeat(bytes),
    })),
  } })) } as unknown as NativeGateway
}

describe('初始化静态 Instruction 净变化', () => {
  it.each([
    ['未整理，仅替换主文件', [800, 2800], -100],
    ['全部整理后写入新主文件', [800], -800],
    ['全部整理后跳过新主文件', [], -1000],
    ['部分规则移除，主文件保留', [1200], -700],
    ['仅复制、跳过或受保护的文件仍在', [1200, 2800], 0],
    ['新内容增加', [2000, 2800], 200],
  ] as const)('%s', async (_label, sizes, expected) => {
    const baseline = createBatchSessionLoadSummaries([report()])
    expect(baseline[0].instructionBaselineTokens).toBe(1000)
    const result = await refreshInstructionSummaries(baseline, adapters, gateway([...sizes]))
    expect(result[0].instructionDeltaTokens).toBe(expected)
  })

  it('整理和新写入连续复查都使用原始基线，未写入 Agent 保持原统计', async () => {
    const baseline = createBatchSessionLoadSummaries([report(), report('codex')])
    const organized = await refreshInstructionSummaries(baseline, adapters, gateway([]), ['claude'])
    const result = await refreshInstructionSummaries(organized, adapters, gateway([800]), ['claude'])
    expect(result[0].instructionDeltaTokens).toBe(-800)
    expect(result[1]).toEqual(baseline[1])
  })

  it('跳过整理保留所有 Agent 行，已知无变化为零，缺失统计为 null', () => {
    const summaries = createBatchSessionLoadSummaries([report(), report('codex')], undefined, ['codex'])
    expect(summaries.map(summary => summary.instructionDeltaTokens)).toEqual([0, null])
  })

  it('按总字节取整，重复来源只计一次', async () => {
    const original = report('claude', [1, 1])
    original.resources.push(original.resources[0])
    const result = await refreshInstructionSummaries(createBatchSessionLoadSummaries([original]), adapters, gateway([2]))
    expect(result[0]).toMatchObject({ instructionBaselineTokens: 1, instructionDeltaTokens: 0 })
  })

  it('读取失败、漏读和未知基线都不冒充零或减负', async () => {
    const baseline = createBatchSessionLoadSummaries([report()])
    const failed = { scanUserResources: async () => { throw new Error('read failed') } } as unknown as NativeGateway
    expect((await refreshInstructionSummaries(baseline, adapters, failed))[0].instructionDeltaTokens).toBeNull()
    const skipped = { scanUserResources: async () => ({ ok: true, value: { rootAvailable: true, files: [], skippedPaths: ['private'] } }) } as unknown as NativeGateway
    expect((await refreshInstructionSummaries(baseline, adapters, skipped))[0].instructionDeltaTokens).toBeNull()
    expect(createBatchSessionLoadSummaries([{ ...report(), skippedPaths: ['private'] }])[0].instructionDeltaTokens).toBeNull()
    const unknown = createBatchSessionLoadSummaries([report()], undefined, ['claude'])
    expect((await refreshInstructionSummaries(unknown, adapters, gateway([])))[0].instructionDeltaTokens).toBeNull()
  })

  it('动态标题要求所有 Agent 已知且不增加，并至少一项减少', () => {
    const base = createBatchSessionLoadSummaries([report()])[0]
    expect(hasConfirmedLoadReduction([])).toBe(false)
    expect(hasConfirmedLoadReduction([base])).toBe(false)
    expect(hasConfirmedLoadReduction([{ ...base, instructionDeltaTokens: -1 }])).toBe(true)
    expect(hasConfirmedLoadReduction([{ ...base, mcpDisabledCount: 1 }])).toBe(true)
    for (const delta of [1, null]) {
      expect(hasConfirmedLoadReduction([{ ...base, instructionDeltaTokens: -10 }, { ...base, agentId: 'codex', instructionDeltaTokens: delta }])).toBe(false)
    }
  })
})
