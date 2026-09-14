import type { NativeInstructionOrganizeResult, NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { NativeResourceOrganizeResult } from '../contracts/resource-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { NativeOrganizeSkillsResult, NativePrepareSkillOrganizeResult } from '../contracts/skill-organize'
import type { AgentId } from '../domain/agent'

export interface OrganizeExecutionSummaryInput {
  instructionResult: NativeInstructionOrganizeResult | null
  preparedInstructions: NativePrepareInstructionOrganizeResult | null
  preparedSkills: NativePrepareSkillOrganizeResult | null
  resourceResult: NativeResourceOrganizeResult | null
  skillResult: NativeOrganizeSkillsResult | null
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
  const instructionBaselineTokens = instructionResources
    .filter((resource) => allInstructionsRemoved || resource.type === 'main')
    .reduce((total, resource) => total + resource.fullLoadTokens, 0)

  const completedSkills = new Set(execution.skillResult?.skills.map((skill) => `${skill.agentId}:${skill.originalPath}`) ?? [])
  const removedSkillsByAgent = new Map<AgentId, number>()
  for (const candidate of execution.preparedSkills?.candidates ?? []) {
    if (!candidate.removeSource || !completedSkills.has(`${candidate.agentId}:${candidate.originalPath}`)) continue
    removedSkillsByAgent.set(candidate.agentId, (removedSkillsByAgent.get(candidate.agentId) ?? 0) + 1)
  }

  const enabledUserPluginNames = new Set(report.resources
    .filter((resource) => resource.kind === 'plugin' && resource.scope === 'user' && resource.enabled === true)
    .map((resource) => resource.name))
  const pluginDisabledCount = execution.resourceResult?.plugins
    .filter((plugin) => enabledUserPluginNames.has(plugin.name)).length ?? 0
  const mcpDisabledCount = execution.resourceResult?.mcps.length ?? 0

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
