import type { AgentId } from '../domain/agent'
import type { ScanKindFailure, ScanReport, ScanResourceKind } from '../contracts/scan-result'
import type { AppError } from '../contracts/app-error'
import { estimateTokensFromBytes } from '../domain/token-estimate'

export interface NeatModeOptions {
  excludeSmallInstructions: boolean
  excludeInstructions: boolean
}
export const defaultNeatModeOptions: Readonly<NeatModeOptions> = {
  // 默认保留小提示词，由用户主动排除。 / Keep short instructions unless explicitly excluded.
  excludeSmallInstructions: false,
  excludeInstructions: false,
}

export function neatModeSelections(
  rows: readonly { report: ScanReport; skippedKinds?: readonly ScanResourceKind[]; failures?: readonly ScanKindFailure[]; error?: AppError }[],
  agentIds: readonly AgentId[],
  options: NeatModeOptions,
): { agentId: AgentId; selectedKinds: ScanResourceKind[] }[] {
  const kinds: ScanResourceKind[] = ['instruction', 'skill', 'mcp', 'plugin']
  return rows.flatMap((row) => {
    if (!agentIds.includes(row.report.agentId) || row.error) return []
    // 与扫描汇总一致：每个 Agent 先汇总字节再估算，1500 本身不排除。 / Match scan totals: sum bytes per Agent before estimating; retain exactly 1500.
    const tokens = estimateTokensFromBytes(row.report.resources.reduce((sum, resource) => sum + (resource.kind === 'instruction' ? resource.fullLoadBytes : 0), 0))
    const excludeInstruction = options.excludeInstructions || (options.excludeSmallInstructions && tokens < 1500)
    const selectedKinds = kinds.filter((kind) => !(kind === 'instruction' && excludeInstruction)
      && !row.skippedKinds?.includes(kind) && !row.failures?.some((failure) => failure.kind === kind)
      && row.report.resources.some((resource) => resource.kind === kind))
    return selectedKinds.length ? [{ agentId: row.report.agentId, selectedKinds }] : []
  })
}
