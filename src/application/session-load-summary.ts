import { organizeItem } from '../contracts/organize-report'
import type { NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { NativeResourceOrganizeResult } from '../contracts/resource-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult } from '../contracts/skill-organize'
import type { AgentId } from '../domain/agent'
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

export function createSessionLoadSummaries(
  report: ScanReport,
  execution: OrganizeExecutionSummaryInput,
): SessionLoadSummary[] {
  const instructionResources = report.resources.filter((resource) => resource.kind === 'instruction')
  const completedInstructionPaths = new Set(execution.instructionResult?.modules.map((module) => module.originalPath) ?? [])
  const removableInstructionCandidates = execution.preparedInstructions?.candidates.filter((candidate) => candidate.sourceType !== 'included') ?? []
  // 全部主文件与规则已移除时，Instruction 基线采用扫描总量；否则只比较主文件。 / Use scan total only after every main/rule was removed; otherwise compare the main file only.
  const allInstructionsRemoved = removableInstructionCandidates.length > 0
    && removableInstructionCandidates.every((candidate) => completedInstructionPaths.has(candidate.originalPath))
  const instructionBaselineBytes = instructionResources
    .filter((resource) => allInstructionsRemoved || resource.type === 'main')
    .reduce((total, resource) => total + resource.fullLoadBytes, 0)
  const instructionBaselineTokens = estimateTokensFromBytes(instructionBaselineBytes)

  const completedSkills = new Set(execution.skillResult?.skills.map((skill) => `${skill.agentId}:${skill.originalPath}`) ?? [])
  const removedSkillsByAgent = new Map<AgentId, number>()
  for (const candidate of execution.preparedSkills?.candidates ?? []) {
    if (!candidate.removeSource || !(execution.skillResult?.outcomes ? execution.skillResult.outcomes.some((outcome) => outcome.itemId === organizeItem('skill', candidate.agentId, candidate.originalPath).itemId && outcome.status === 'done') : completedSkills.has(`${candidate.agentId}:${candidate.originalPath}`))) continue
    removedSkillsByAgent.set(candidate.agentId, (removedSkillsByAgent.get(candidate.agentId) ?? 0) + 1)
  }

  const enabledUserPluginNames = new Set(report.resources
    .filter((resource) => resource.kind === 'plugin' && resource.scope === 'user' && resource.enabled === true)
    .map((resource) => resource.name))
  const pluginDisabledCount = execution.resourceResult?.plugins
    .filter((plugin) => plugin.userState === 'disabled' && enabledUserPluginNames.has(plugin.name)).length ?? 0
  const mcpDisabledCount = execution.resourceResult?.mcps.filter((mcp) => mcp.userState === 'disabled').length ?? 0

  const summaries: SessionLoadSummary[] = [{
    agentId: report.agentId,
    instructionBaselineTokens,
    instructionDeltaTokens: null,
    mcpDisabledCount,
    pluginDisabledCount,
    skillRemovedCount: removedSkillsByAgent.get(report.agentId) ?? 0,
  }]

  for (const [agentId, skillRemovedCount] of removedSkillsByAgent) {
    if (agentId === report.agentId) continue
    summaries.push({
      agentId,
      instructionBaselineTokens: null,
      instructionDeltaTokens: null,
      mcpDisabledCount: 0,
      pluginDisabledCount: 0,
      skillRemovedCount,
    })
  }

  return summaries
}

/** 多 Agent 批次按来源归并结果，避免其他 Agent 的 MCP/Plugin 计入当前会话。 / Aggregate batch results by source so another Agent's MCP or Plugin is never counted locally. */
export function createBatchSessionLoadSummaries(
  reports: readonly ScanReport[], execution: OrganizeExecutionSummaryInput,
): SessionLoadSummary[] {
  const completedInstructions = new Set(execution.instructionResult?.modules.map((module) => `${module.agentId ?? ''}:${module.originalPath}`) ?? [])
  const removedSkills = new Map<AgentId, number>()
  for (const candidate of execution.preparedSkills?.candidates ?? []) {
    const complete = execution.skillResult?.outcomes ? execution.skillResult.outcomes.some((outcome) => outcome.itemId === organizeItem('skill', candidate.agentId, candidate.originalPath).itemId && outcome.status === 'done') : execution.skillResult?.skills.some((skill) => skill.agentId === candidate.agentId && skill.originalPath === candidate.originalPath)
    if (complete && candidate.removeSource) removedSkills.set(candidate.agentId, (removedSkills.get(candidate.agentId) ?? 0) + 1)
  }
  return reports.map((report) => {
    const instructions = report.resources.filter((resource) => resource.kind === 'instruction')
    const sourcePaths = new Set(instructions.map((resource) => resource.sourcePath.split('/.').at(-1)).filter((path): path is string => Boolean(path)).map((path) => `.${path}`))
    const selected = execution.preparedInstructions?.candidates.filter((candidate) => (!candidate.agentId || candidate.agentId === report.agentId) && sourcePaths.has(candidate.originalPath) && candidate.sourceType !== 'included') ?? []
    const allRemoved = selected.length > 0 && selected.every((candidate) => completedInstructions.has(`${report.agentId}:${candidate.originalPath}`) || completedInstructions.has(`:${candidate.originalPath}`))
    return {
      agentId: report.agentId,
      instructionBaselineTokens: estimateTokensFromBytes(instructions.filter((resource) => allRemoved || resource.type === 'main').reduce((total, resource) => total + resource.fullLoadBytes, 0)),
      instructionDeltaTokens: null,
      mcpDisabledCount: execution.resourceResult?.mcps.filter((resource) => resource.agentId === report.agentId && resource.userState === 'disabled').length ?? 0,
      pluginDisabledCount: execution.resourceResult?.plugins.filter((resource) => resource.agentId === report.agentId && resource.userState === 'disabled').length ?? 0,
      skillRemovedCount: removedSkills.get(report.agentId) ?? 0,
    }
  })
}

export function applyNewInstructionToSessionLoad(
  summaries: readonly SessionLoadSummary[],
  agentId: AgentId,
  newInstructionTokens: number,
): SessionLoadSummary[] {
  return summaries.map((summary) => summary.agentId === agentId
    ? {
        ...summary,
        instructionDeltaTokens: summary.instructionBaselineTokens === null
          ? null
          : newInstructionTokens - summary.instructionBaselineTokens,
      }
    : summary)
}
