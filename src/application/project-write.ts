import { managesResource } from './agent-capabilities'
import { agentResourceKinds, type AgentResourceKind } from '../contracts/agent-config'
import type { ProjectClearCheck, ProjectClearMode, ProjectClearRequest, ProjectClearResult, ProjectConflictResolution, ProjectInput, ProjectPlan, ProjectSnapshot, ProjectWriteResult, PendingProject } from '../contracts/project-write'
import type { AppError } from '../contracts/app-error'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'

export interface ProjectWriteGateway {
  prepareProject(input: ProjectInput): Promise<GatewayResult<ProjectSnapshot>>
  applyProject(plan: ProjectPlan): Promise<GatewayResult<ProjectWriteResult>>
  pendingProject(path: string): Promise<GatewayResult<PendingProject | null>>
  resumeProject(path: string): Promise<GatewayResult<ProjectWriteResult>>
  inspectProjectClear(request: ProjectClearRequest): Promise<GatewayResult<ProjectClearCheck>>
  clearProject(request: ProjectClearRequest, mode: ProjectClearMode, plan?: import('../contracts/project-write').ProjectClearPlan): Promise<GatewayResult<ProjectClearResult>>
}
export interface ProjectWriteServices {
  prepareProject(input: ProjectInput): Promise<GatewayResult<ProjectPlan>>
  applyProject(plan: ProjectPlan): Promise<GatewayResult<ProjectWriteResult>>
  pendingProject(path: string): Promise<GatewayResult<PendingProject | null>>
  resumeProject(path: string): Promise<GatewayResult<ProjectWriteResult>>
  inspectProjectClear(request: ProjectClearRequest): Promise<GatewayResult<ProjectClearCheck>>
  clearProject(request: ProjectClearRequest, mode: ProjectClearMode): Promise<GatewayResult<ProjectClearResult>>
  resolveProjectConflicts(plan: ProjectPlan, decisions: Readonly<Record<string, ProjectConflictResolution>>): Promise<GatewayResult<ProjectPlan>>
}
export type ConfigurationWriteGateway = Pick<ProjectWriteGateway, 'prepareProject' | 'applyProject' | 'pendingProject' | 'resumeProject'>
export type ConfigurationWriteServices = Omit<ProjectWriteServices, 'inspectProjectClear' | 'clearProject'>

export function createProjectWriteServices(adapters: AdapterRegistry, gateway: ProjectWriteGateway): ProjectWriteServices {
  return {
    ...createConfigurationWriteServices(adapters, gateway),
    inspectProjectClear: request => gateway.inspectProjectClear(request),
    async clearProject(request, mode) {
      if (mode === 'recordsOnly') return gateway.clearProject(request, mode)
      try {
        const adapter = adapters.get(request.agentId)
        if (!adapter?.createProjectClearWrites) return { ok: false, error: { code: 'unsupported', params: {} } }
        const check = await gateway.inspectProjectClear(request)
        if (!check.ok) return check
        const writes = adapter.createProjectClearWrites(check.value)
        return await gateway.clearProject(request, mode, { lockHash: check.value.lockHash, writes })
      } catch (error) { return planFailure(error) }
    },
  }
}

// 共用预检、执行及冲突决策；项目清除不属于用户级入口。 / Share preparation, execution and conflict decisions, excluding project clearing from the user entry.
export function createConfigurationWriteServices(adapters: AdapterRegistry, gateway: ConfigurationWriteGateway, scope: import('../contracts/project-write').ConfigurationScope = 'project', protectedKinds: readonly string[] = []): ConfigurationWriteServices {
  const allowed = (input: ProjectInput, resolved: readonly { kind: string }[] = []) => {
    const kinds = [...input.resources.map(item => item.resourceId.split('/')[0]), ...(input.existingResources ?? []).map(item => item.kind), ...resolved.map(item => item.kind)]
    if (input.instruction || input.instructionFiles?.length) kinds.push('instruction')
    if (input.pluginState || input.pluginRemoval) kinds.push('plugin')
    return kinds.every(kind => !agentResourceKinds.includes(kind as AgentResourceKind) || managesResource(adapters, input.agentId, scope, kind as AgentResourceKind))
  }
  return createConfigurationPlanServices({
    // 显式转发，保留类实例的原型方法及 this。 / Forward explicitly to preserve prototype methods and their receiver.
    applyProject: request => allowed(request.snapshot.input, request.snapshot.resources) ? gateway.applyProject(request) : Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } }),
    pendingProject: path => gateway.pendingProject(path),
    resumeProject: path => gateway.resumeProject(path),
    prepareProject: input => allowed(input) && adapters.get(input.agentId)?.createProjectPlan
      ? gateway.prepareProject(input)
      : Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } }),
  }, (snapshot, decisions) => {
    const adapter = adapters.get(snapshot.input.agentId)
    if (!allowed(snapshot.input, snapshot.resources) || !adapter?.createProjectPlan) throw { code: 'unsupported', params: {} }
    return adapter.createProjectPlan(snapshot, decisions, scope, protectedKinds)
  })
}

export function createConfigurationPlanServices(gateway: ConfigurationWriteGateway, plan: (snapshot: ProjectSnapshot, decisions: Readonly<Record<string, ProjectConflictResolution>>) => ProjectPlan): ConfigurationWriteServices {
  return {
    async prepareProject(input) {
      try {
        const result = await gateway.prepareProject(input)
        return result.ok ? { ok: true, value: plan(result.value, {}) } : result
      } catch (error) { return planFailure(error) }
    },
    applyProject: request => gateway.applyProject(request),
    pendingProject: path => gateway.pendingProject(path),
    resumeProject: path => gateway.resumeProject(path),
    async resolveProjectConflicts(request, decisions) {
      try { return { ok: true, value: plan(request.snapshot, decisions) } }
      catch (error) { return planFailure(error) }
    },
  }
}
function planFailure(error: unknown): GatewayResult<never> {
  return { ok: false, error: typeof error === 'object' && error !== null && 'code' in error ? error as AppError : { code: 'operationFailed', params: { reason: 'invalidFile' } } }
}

const recoveries = new WeakMap<ConfigurationWriteServices, Map<string, Promise<void>>>()
export function recoverConfigurationBeforeEdit(services: ConfigurationWriteServices, path: string): Promise<void> {
  let requests = recoveries.get(services)
  if (!requests) { requests = new Map(); recoveries.set(services, requests) }
  const existing = requests.get(path)
  if (existing) return existing
  const request = (async () => {
    const pending = await services.pendingProject(path)
    if (pending.ok && pending.value) await services.resumeProject(path)
  })().finally(() => requests!.delete(path))
  requests.set(path, request)
  return request
}
