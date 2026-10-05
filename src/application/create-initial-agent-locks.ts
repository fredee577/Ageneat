import type { AppError } from '../contracts/app-error'
import type { PresetResourceReference } from '../contracts/preset'
import type { ProjectPlan } from '../contracts/project-write'
import type { ScanReport } from '../contracts/scan-result'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { OrganizeExecutionSummaryInput } from './session-load-summary'
import { prepareResourceCandidates } from './organize-resources'

/** 仅初始化调用；输入已排除 organize:false，最终以保留实体和 Library 的一致性为准。 / Initialization only; policy-filtered inputs require matching retained native content. */
export async function createInitialAgentLocks(
  reports: readonly ScanReport[], execution: OrganizeExecutionSummaryInput,
  adapters: AdapterRegistry, gateway: NativeGateway,
): Promise<GatewayResult<void>> {
  if (!gateway.readLibrary || !gateway.readAgentLock || !gateway.prepareInitialAgentLock || !gateway.createInitialAgentLock) {
    return { ok: false, error: { code: 'unsupported', params: {} } }
  }
  const catalog = await gateway.readLibrary()
  if (!catalog.ok) return catalog
  let failure: AppError | undefined
  for (const report of reports) {
    const adapter = adapters.get(report.agentId)
    if (!report.rootAvailable || !adapter?.createProjectPlan || !adapter.configurationResourcePaths) continue
    try {
      const existing = await gateway.readAgentLock(report.agentId)
      if (!existing.ok) { failure ??= existing.error; continue }
      if (existing.value) continue
      const references = new Map<string, PresetResourceReference>()
      const skillPaths = new Map<string, string>()
      for (const resource of report.resources) {
        if (report.symlinkPaths?.includes(resource.sourcePath) || resource.sourcePath !== resource.resolvedPath) continue
        if (resource.kind === 'skill') {
          const candidate = adapter.createSkillOrganizeCandidates({ ...report, resources: [resource] }, 'copy').candidates[0]
          const library = catalog.value.resources.find(item => item.kind === 'skill' && item.name === resource.name)
          if (candidate?.expectedEntryType === 'directory' && library) {
            references.set(library.id, { resourceId: library.id })
            skillPaths.set(library.id, candidate.originalPath)
          }
        } else if (resource.kind === 'mcp' || resource.kind === 'plugin') {
          if (resource.kind === 'plugin' && resource.scope !== 'user' || resource.kind === 'mcp' && resource.origin && resource.origin !== 'user') continue
          // 复用入库比对，Plugin 只有 upToDate 才登记，避免收录不同内容的旧版本。 / Reuse ingestion comparison; only up-to-date plugins qualify.
          const result = await prepareResourceCandidates({ ...report, resources: [resource] }, [resource.kind], adapters, gateway)
          if (!result.ok || result.value.conflicts.length) continue
          const candidates = resource.kind === 'mcp'
            ? result.value.mcps.filter(item => item.libraryStatus === 'existing')
            : result.value.plugins.filter(item => item.libraryAction === 'upToDate' && item.userEnabled)
          for (const item of candidates) {
            const library = catalog.value.resources.find(entry => entry.id === item.resourceId)
            if (library) references.set(library.id, { resourceId: library.id, ...(library.version ? { version: library.version } : {}) })
          }
        }
      }
      for (const module of execution.instructionResult?.modules ?? []) {
        if (module.agentId === report.agentId && module.sourceAction === 'copy'
          && report.resources.some(resource => resource.kind === 'instruction' && resource.sourcePath.endsWith(`/${module.originalPath}`)
            && !report.symlinkPaths?.includes(resource.sourcePath) && resource.sourcePath === resource.resolvedPath)) {
          references.set(module.resourceId, { resourceId: module.resourceId, order: references.size })
        }
      }
      const plans: ProjectPlan[] = []
      for (const reference of references.values()) {
        const result = await gateway.prepareInitialAgentLock({ agentId: report.agentId, resources: [reference] })
        if (!result.ok) { failure ??= result.error; continue }
        if (result.value.lock) continue
        const snapshot = result.value
        const paths = adapter.configurationResourcePaths(snapshot, 'user', reference.resourceId)
        if (skillPaths.has(reference.resourceId) && !paths.includes(skillPaths.get(reference.resourceId)!)) continue
        const plan = adapter.createProjectPlan(snapshot, {}, 'user')
        // 只接纳无需改写的计划；不展示冲突，也不执行配置应用。 / Adopt unchanged plans only, without conflict UI or native writes.
        if (plan.conflicts?.length || !plan.writes.length && !plan.skills.length) continue
        if (plan.writes.some(write => {
          const file = snapshot.files.find(item => item.path === write.path)
          return !file?.hash || file.executable !== write.executable || JSON.stringify(file.bytes) !== JSON.stringify(write.bytes)
        })) continue
        if (plan.skills.some(skill => {
          const target = snapshot.files.find(file => file.path === skill.path)
          const source = snapshot.resources.find(item => item.resourceId === skill.resourceId)?.files[0]
          return !target?.hash || target.hash !== source?.hash
        })) continue
        plans.push(plan)
      }
      const saved = await gateway.createInitialAgentLock({ agentId: report.agentId, plans })
      if (!saved.ok) failure ??= saved.error
    } catch { failure ??= { code: 'operationFailed', params: {} } }
  }
  return failure ? { ok: false, error: failure } : { ok: true, value: undefined }
}
