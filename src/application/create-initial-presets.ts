import { organizeItem } from '../contracts/organize-report'
import type { LibraryResource } from '../contracts/library'
import type { SavePresetRequest } from '../contracts/preset'
import type { OrganizeExecutionSummaryInput } from './session-load-summary'
import type { NativeGateway } from './ports/native-gateway'
import type { AgentId, ExecutableAgentId } from '../domain/agent'
import type { AppError } from '../contracts/app-error'

export interface InitialPresetFailure {
  agentId: ExecutableAgentId
  error: AppError
}

export interface InitialPresetSummary {
  createdAgentIds: ExecutableAgentId[]
  existingAgentIds: ExecutableAgentId[]
  failed: InitialPresetFailure[]
}

interface InitialPresetInput {
  execution: OrganizeExecutionSummaryInput
  targetAgentIds: readonly ExecutableAgentId[]
}

const presetSlug: Record<ExecutableAgentId, string> = {
  claude: 'claude',
  codex: 'codex',
  hermesAgent: 'hermes',
  piAgent: 'pi',
}

const presetAgentName: Record<ExecutableAgentId, string> = {
  claude: 'Claude',
  codex: 'Codex',
  hermesAgent: 'Hermes',
  piAgent: 'Pi',
}

export function initialPresetResourceId(agentId: ExecutableAgentId): string {
  return `preset/initial-${presetSlug[agentId]}`
}

/** 仅从本轮已确认可用的 Library 资源生成首次环境预设。 / Create initial presets only from Library resources confirmed by this run. */
export async function createInitialPresets(input: InitialPresetInput, gateway: NativeGateway): Promise<InitialPresetSummary> {
  const summary: InitialPresetSummary = { createdAgentIds: [], existingAgentIds: [], failed: [] }
  const targetAgentIds = [...new Set(input.targetAgentIds)]
  if (!targetAgentIds.length) return summary
  if (!gateway.readLibrary || !gateway.savePreset) {
    const error = { code: 'unsupported' as const, params: {} }
    summary.failed.push(...targetAgentIds.map((agentId) => ({ agentId, error })))
    return summary
  }
  let catalog: Awaited<ReturnType<NonNullable<NativeGateway['readLibrary']>>>
  try {
    catalog = await gateway.readLibrary()
  } catch {
    const error = operationFailed()
    summary.failed.push(...targetAgentIds.map((agentId) => ({ agentId, error })))
    return summary
  }
  if (!catalog.ok) {
    summary.failed.push(...targetAgentIds.map((agentId) => ({ agentId, error: catalog.error })))
    return summary
  }

  const selected = selectedResourceIds(input.execution, targetAgentIds)
  for (const agentId of targetAgentIds) {
    const resourceIds = selected.get(agentId) ?? []
    if (!resourceIds.length) continue
    const resourceId = initialPresetResourceId(agentId)
    if (catalog.value.resources.some((resource) => resource.id === resourceId && resource.kind === 'preset')) {
      summary.existingAgentIds.push(agentId)
      continue
    }
    const resources = resourceIds.flatMap((id) => catalog.value.resources.find((resource) => resource.id === id && resource.access !== 'readOnly') ?? [])
    const request = createRequest(agentId, resources)
    if (!request) continue
    let saved: Awaited<ReturnType<NonNullable<NativeGateway['savePreset']>>>
    try {
      saved = await gateway.savePreset(request)
    } catch {
      summary.failed.push({ agentId, error: operationFailed() })
      continue
    }
    if (saved.ok) summary.createdAgentIds.push(agentId)
    else summary.failed.push({ agentId, error: saved.error })
  }
  return summary
}

function operationFailed(): AppError {
  return { code: 'operationFailed', params: {} }
}

function selectedResourceIds(execution: OrganizeExecutionSummaryInput, targetAgentIds: readonly ExecutableAgentId[]): Map<ExecutableAgentId, string[]> {
  const targetAgents = new Set(targetAgentIds)
  const selected = new Map(targetAgentIds.map((agentId) => [agentId, [] as string[]]))
  const skipped = new Set(execution.userSkippedItemIds ?? [])
  const add = (agentId: ExecutableAgentId, resourceId: string) => {
    const resources = selected.get(agentId)
    if (resources && !resources.includes(resourceId)) resources.push(resourceId)
  }

  for (const module of execution.instructionResult?.modules ?? []) {
    if (isTargetAgent(module.agentId, targetAgents)) add(module.agentId, module.resourceId)
  }
  for (const skill of execution.skillResult?.skills ?? []) {
    const skippedSkill = skipped.has(organizeItem('skill', skill.agentId, skill.originalPath).itemId)
    if (skippedSkill) continue
    if (isTargetAgent(skill.agentId, targetAgents)) add(skill.agentId, skill.resourceId)
    else if (skill.agentId === 'agentsSharedSkills') for (const agentId of targetAgentIds) add(agentId, skill.resourceId)
  }
  for (const mcp of execution.resourceResult?.mcps ?? []) {
    if (mcp.action !== 'remove' && mcp.action !== 'userSkip' && isTargetAgent(mcp.agentId, targetAgents)) add(mcp.agentId, mcp.resourceId)
  }
  for (const plugin of execution.resourceResult?.plugins ?? []) {
    if (plugin.action !== 'userSkip' && isTargetAgent(plugin.agentId, targetAgents)) add(plugin.agentId, plugin.resourceId)
  }
  return selected
}

function isTargetAgent(agentId: AgentId | undefined, targetAgents: ReadonlySet<ExecutableAgentId>): agentId is ExecutableAgentId {
  return agentId !== undefined && targetAgents.has(agentId as ExecutableAgentId)
}

function createRequest(agentId: ExecutableAgentId, resources: readonly LibraryResource[]): SavePresetRequest | null {
  const unique = resources.filter((resource, index) => resources.findIndex((item) => item.id === resource.id) === index)
  if (!unique.length) return null
  let instructionOrder = 0
  return {
    expectedChecksum: null,
    preset: {
      resourceId: initialPresetResourceId(agentId),
      type: 'preset',
      name: `Previous setup · ${presetAgentName[agentId]}`,
      note: `Previous ${presetAgentName[agentId]} setup saved during initialization. / 初始化时保存的 ${presetAgentName[agentId]} 原有配置。`,
      agentId: unique.some(resource => resource.kind === 'plugin') ? agentId : 'all',
      resources: unique.map((resource) => ({ resourceId: resource.id, ...(resource.kind === 'instruction' ? { order: instructionOrder++ } : {}) })),
    },
  }
}
