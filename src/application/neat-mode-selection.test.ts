import { describe, expect, it } from 'vitest'
import type { ScanReport, ScanInstruction } from '../contracts/scan-result'
import { defaultNeatModeOptions, neatModeSelections } from './neat-mode-selection'

const instruction = (bytes: number): ScanInstruction => ({ kind: 'instruction', id: 'instruction:test', name: 'Test', type: 'main', importOrigin: null, sourcePath: '/test', resolvedPath: '/test', fullLoadBytes: bytes, fullLoadTokens: 99999 })
const report = (bytes: number): ScanReport => ({ agentId: 'codex', rootAvailable: true, skippedPaths: [], resources: [instruction(bytes)] })
const options = (small: boolean, all: boolean) => ({ excludeSmallInstructions: small, excludeInstructions: all })

describe('Neat Instruction 排除规则', () => {
  it.each([
    [false, false, true, true], [true, false, false, true],
    [false, true, false, false], [true, true, false, false],
  ])('两个选项组合 small=%s all=%s', (small, all, retainsSmall, retainsLarge) => {
    expect(neatModeSelections([{ report: report(4000) }], ['codex'], options(small, all)).length > 0).toBe(retainsSmall)
    expect(neatModeSelections([{ report: report(8000) }], ['codex'], options(small, all)).length > 0).toBe(retainsLarge)
  })
  it('默认不排除小提示词', () => {
    expect(defaultNeatModeOptions).toEqual(options(false, false))
    expect(neatModeSelections([{ report: report(4000) }], ['codex'], defaultNeatModeOptions)[0].selectedKinds).toEqual(['instruction'])
  })
  it('勾选后仅排除小于 1500，按汇总字节估算', () => {
    expect(neatModeSelections([{ report: report(5996) }], ['codex'], options(true, false))).toEqual([])
    const aggregate = { ...report(0), resources: [instruction(2997), instruction(2997)] }
    expect(neatModeSelections([{ report: aggregate }], ['codex'], options(true, false))).toEqual([])
    expect(neatModeSelections([{ report: report(5997) }], ['codex'], options(true, false))[0].selectedKinds).toEqual(['instruction'])
    expect(neatModeSelections([{ report: report(6000) }], ['codex'], options(true, false))).toHaveLength(1)
  })
  it('每个 Agent 独立判断，保留其他类别及原失败/跳过限制', () => {
    const codex = report(4000)
    codex.resources.push({ kind: 'mcp', id: 'mcp:test', name: 'Test', sourcePath: '/mcp', resolvedPath: '/mcp', description: null, transport: 'stdio' })
    expect(neatModeSelections([{ report: codex }, { report: { ...report(8000), agentId: 'claude' } }], ['codex', 'claude'], options(true, false))).toEqual([
      { agentId: 'codex', selectedKinds: ['mcp'] }, { agentId: 'claude', selectedKinds: ['instruction'] },
    ])
    expect(neatModeSelections([{ report: codex, skippedKinds: ['mcp'] }], ['codex'], options(true, false))).toEqual([])
    expect(neatModeSelections([{ report: codex, failures: [{ kind: 'mcp', phase: 'nativeScan', error: { code: 'scanFailed', params: {} } }] }], ['codex'], options(true, false))).toEqual([])
    expect(neatModeSelections([{ report: codex, error: { code: 'scanFailed', params: {} } }], ['codex'], options(false, false))).toEqual([])
    expect(neatModeSelections([{ report: codex }], [], options(false, false))).toEqual([])
  })
})
