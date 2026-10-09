import { organizeItem } from '../contracts/organize-report'
import type { NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { NativeResourceOrganizeResult } from '../contracts/resource-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult } from '../contracts/skill-organize'
import type { AgentId } from '../domain/agent'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
import { scanUserResourceStage } from './resource-scan'
import { estimateTokensFromBytes } from '../domain/token-estimate'

export interface OrganizeExecutionSummaryInput {
  instructionResult: NativeInstructionOrganizeResult | null
  preparedInstructions: NativePrepareInstructionOrganizeResult | null
  preparedSkills: NativePrepareSkillOrganizeResult | null
  resourceResult: NativeResourceOrganizeResult | null
  skillResult: NativeOrganizeSkillsResult | null
  userSkippedItemIds?: readonly string[]
}

export interface SessionLoadSummary {
  agentId: AgentId
  instructionBaselineTokens: number | null
  instructionDeltaTokens: number | null
  mcpDisabledCount: number
  pluginDisabledCount: number
  skillRemovedCount: number
}

/** 多 Agent 批次按来源归并结果，避免其他 Agent 的 MCP/Plugin 计入当前会话。 / Aggregate batch results by source so another Agent's MCP or Plugin is never counted locally. */
export function createBatchSessionLoadSummaries(
  reports: readonly ScanReport[], execution: OrganizeExecutionSummaryInput = { instructionResult: null, preparedInstructions: null, preparedSkills: null, resourceResult: null, skillResult: null }, unknownAgentIds: readonly AgentId[] = [],
): SessionLoadSummary[] {
  const removedSkills = new Map<AgentId, number>()
  for (const candidate of execution.preparedSkills?.candidates ?? []) {
    const complete = execution.skillResult?.outcomes ? execution.skillResult.outcomes.some((outcome) => outcome.itemId === organizeItem('skill', candidate.agentId, candidate.originalPath).itemId && outcome.status === 'done') : execution.skillResult?.skills.some((skill) => skill.agentId === candidate.agentId && skill.originalPath === candidate.originalPath)
    if (complete && candidate.removeSource) removedSkills.set(candidate.agentId, (removedSkills.get(candidate.agentId) ?? 0) + 1)
  }
  return reports.map((report) => {
    const baseline = unknownAgentIds.includes(report.agentId) ? null : instructionTokens(report)
    return {
      agentId: report.agentId,
      instructionBaselineTokens: baseline,
      instructionDeltaTokens: baseline === null ? null : 0,
      mcpDisabledCount: execution.resourceResult?.mcps.filter((resource) => resource.agentId === report.agentId && resource.userState === 'disabled').length ?? 0,
      pluginDisabledCount: execution.resourceResult?.plugins.filter((resource) => resource.agentId === report.agentId && resource.userState === 'disabled').length ?? 0,
      skillRemovedCount: removedSkills.get(report.agentId) ?? 0,
    }
  })
}

// 基线与最终状态使用同一 Adapter 范围，按总字节取整；不推断候选是否实际移除。 / Compare the same Adapter scope using total bytes, never inferred candidate removal.
function instructionTokens(report: ScanReport): number | null {
  if (report.skippedPaths.length) return null
  const files = new Map(report.resources.filter(resource => resource.kind === 'instruction').map(resource => [resource.sourcePath, resource.fullLoadBytes]))
  if ([...files.values()].some(bytes => !Number.isFinite(bytes) || bytes < 0)) return null
  return estimateTokensFromBytes([...files.values()].reduce((total, bytes) => total + bytes, 0))
}

export async function refreshInstructionSummaries(
  summaries: readonly SessionLoadSummary[], adapters: AdapterRegistry, gateway: NativeGateway,
  agentIds: readonly AgentId[] = summaries.map(summary => summary.agentId),
): Promise<SessionLoadSummary[]> {
  return Promise.all(summaries.map(async summary => {
    if (!agentIds.includes(summary.agentId) || summary.instructionBaselineTokens === null) return summary
    const result = await scanUserResourceStage(summary.agentId, 'instruction', adapters, gateway)
    const finalTokens = result.ok ? instructionTokens(result.value) : null
    return { ...summary, instructionDeltaTokens: finalTokens === null ? null : finalTokens - summary.instructionBaselineTokens }
  }))
}

export function hasConfirmedLoadReduction(summaries: readonly SessionLoadSummary[]): boolean {
  return summaries.length > 0
    && summaries.every(summary => summary.instructionDeltaTokens !== null && summary.instructionDeltaTokens <= 0)
    && summaries.some(summary => summary.instructionDeltaTokens! < 0 || summary.skillRemovedCount > 0 || summary.pluginDisabledCount > 0 || summary.mcpDisabledCount > 0)
}
