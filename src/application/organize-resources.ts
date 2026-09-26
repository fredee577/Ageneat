import { organizeItem, type OrganizeItem } from '../contracts/organize-report'
import { addIssue, guardedCall, failExecutionGroup, mergeReport, relatedGroups, operationError } from './organize-outcome'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeBackupResult } from '../contracts/backup'
import type { NativePrepareResourceOrganizeResult, NativeResourceOrganizeResult, ResourceConflictDecision } from '../contracts/resource-organize'
import type { ScanReport } from '../contracts/scan-result'
import type { ScanResourceKind } from '../contracts/scan-result'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { NativePrepareResourceOrganizeRequest, NativeResourceOrganizeRequest } from '../contracts/resource-organize'
import type { NativePrepareSkillOrganizeResult } from '../contracts/skill-organize'
import type { AgentId } from '../domain/agent'

export async function prepareResources(
  report: ScanReport,
  selectedKinds: readonly ScanResourceKind[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativePrepareResourceOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.prepareResources) return { ok: false, error: { code: 'unsupported', params: {} } }
  const initialized = await nativeGateway.initializeAgeneatData()
  if (!initialized.ok) return initialized
  return prepareResourceCandidates(report, selectedKinds, adapterRegistry, nativeGateway)
}

export function organizeResources(
  report: ScanReport,
  selectedKinds: readonly ScanResourceKind[],
  backup: NativeBackupResult,
  prepared: NativePrepareResourceOrganizeResult,
  decisions: readonly ResourceConflictDecision[],
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<GatewayResult<NativeResourceOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.organizeResources) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  return nativeGateway.organizeResources(adapter.createResourceOrganizeRequest(report, selectedKinds, backup.backupId, prepared, decisions))
}

export async function prepareResourceCandidates(
  report: ScanReport, selectedKinds: readonly ScanResourceKind[], adapterRegistry: AdapterRegistry, gateway: NativeGateway,
): Promise<GatewayResult<NativePrepareResourceOrganizeResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !gateway.prepareResources || !gateway.readSourceSnapshots) return { ok: false, error: { code: 'unsupported', params: {} } }
  const request = adapter.createResourceOrganizePreparationRequest(report, selectedKinds)
  const sources = await gateway.readSourceSnapshots(adapter.resourceSourceReferences(request))
  if (!sources.ok) return sources
  try { return await gateway.prepareResources(adapter.resolveResourceSources(request, sources.value)) }
  catch { return { ok: false, error: { code: 'preconditionFailed', params: {} } } }
}

export async function prepareBatchResources(
  participants: readonly { report: ScanReport, selectedKinds: readonly ScanResourceKind[] }[], adapterRegistry: AdapterRegistry, gateway: NativeGateway,
): Promise<GatewayResult<NativePrepareResourceOrganizeResult>> {
  if (!gateway.prepareResources || !gateway.readSourceSnapshots) return { ok: false, error: { code: 'unsupported', params: {} } }
  const initialized = await gateway.initializeAgeneatData()
  if (!initialized.ok) return initialized
  const value: NativePrepareResourceOrganizeResult = { mcps: [], plugins: [], apiKeys: [], conflicts: [], issues: [], outcomes: [] }
  const snapshots = new Map<string, Awaited<ReturnType<NonNullable<NativeGateway['readSourceSnapshots']>>>>()
  const resolved: NativePrepareResourceOrganizeRequest = { mcps: [], plugins: [], apiKeys: [] }
  for (const { report, selectedKinds } of participants) {
    const adapter = adapterRegistry.get(report.agentId)
    if (!adapter) { addIssue(value, { code: 'unsupported', params: {} }, 'preflight', 'prepareResource'); value.blocked = true; break }
    let request: ReturnType<typeof adapter.createResourceOrganizePreparationRequest>
    try { request = adapter.createResourceOrganizePreparationRequest(report, selectedKinds) }
    catch (reason) { addIssue(value, { ...operationError(reason), params: { ...operationError(reason).params, agentId: report.agentId } }, 'preflight', 'prepareResource'); continue }
    const units = [
      ...request.mcps.map((candidate) => ({ intent: { mcps: [candidate], plugins: [], apiKeys: [] }, item: organizeItem('mcp', candidate.agentId, candidate.originalPath, candidate.name) })),
      ...request.plugins.map((candidate) => ({ intent: { mcps: [], plugins: [candidate], apiKeys: [] }, item: organizeItem('plugin', candidate.agentId, candidate.originalPath, candidate.identifier) })),
      ...request.apiKeys.map((candidate) => ({ intent: { mcps: [], plugins: [], apiKeys: [candidate] }, item: organizeItem('apiKey', candidate.agentId, candidate.originalPath, candidate.keyName) })),
    ]
    for (const { intent, item } of units) {
      if (value.blocked) break
      const sources: import('../contracts/source-snapshot').SourceSnapshot[] = []
      let failed = false
      for (const reference of adapter.resourceSourceReferences(intent)) {
        const key = `${reference.agentId}:${reference.path}:${Boolean(reference.allowReadOnlySymlinks)}`
        if (!snapshots.has(key)) snapshots.set(key, await guardedCall(() => gateway.readSourceSnapshots!([reference])))
        const snapshot = snapshots.get(key)!
        if (!snapshot.ok) { addIssue(value, snapshot.error, 'preflight', 'readSource', item); failed = true; break }
        sources.push(...snapshot.value)
      }
      if (failed) continue
      let native: NativePrepareResourceOrganizeRequest
      try { native = adapter.resolveResourceSources(intent, sources) }
      catch (reason) { const error = operationError(reason); addIssue(value, { ...error, params: { reason: 'invalidConfiguration', ...error.params } }, 'preflight', 'parseSource', item); continue }
      const result = await guardedCall(() => gateway.prepareResources!(native))
      if (!result.ok) {
        addIssue(value, result.error, 'preflight', 'prepareResource', item)
        value.blocked ||= result.error.params.blocked === true
      } else {
        resolved.mcps.push(...native.mcps); resolved.plugins.push(...native.plugins); resolved.apiKeys.push(...native.apiKeys)
      }
    }
  }
  if (!value.blocked && (resolved.mcps.length || resolved.plugins.length || resolved.apiKeys.length)) {
    const result = await guardedCall(() => gateway.prepareResources!(resolved))
    if (result.ok) { Object.assign(value, { mcps: result.value.mcps, plugins: result.value.plugins, apiKeys: result.value.apiKeys, conflicts: result.value.conflicts }); mergeReport(value, result.value) }
    else { addIssue(value, result.error, 'preflight', 'prepareResourceBatch'); value.blocked = true }
  }
  return { ok: true, value }
}

export async function organizeBatchResources(
  participants: readonly { report: ScanReport, selectedKinds: readonly ScanResourceKind[] }[], backup: NativeBackupResult,
  prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[], adapterRegistry: AdapterRegistry, gateway: NativeGateway, deferredSkills?: NativePrepareSkillOrganizeResult, deferredSettingsAgents: ReadonlySet<AgentId> = new Set(),
): Promise<GatewayResult<NativeResourceOrganizeResult>> {
  if (!gateway.organizeResources) return { ok: false, error: { code: 'unsupported', params: {} } }
  const value: NativeResourceOrganizeResult = { mcps: [], plugins: [], apiKeys: [], issues: [], outcomes: [] }
  type Unit = { item: OrganizeItem; keys: string[]; prepared: NativePrepareResourceOrganizeResult }
  const empty = (): NativePrepareResourceOrganizeResult => ({ mcps: [], plugins: [], apiKeys: [], conflicts: [] })
  const units: Unit[] = [
    ...prepared.mcps.map((candidate) => ({ item: organizeItem('mcp', candidate.agentId, candidate.originalPath, candidate.name), keys: [`source:${candidate.agentId}:${candidate.source.path}`, `resource:${candidate.resourceId}`], prepared: { ...empty(), mcps: [candidate] } })),
    ...prepared.plugins.map((candidate) => ({ item: organizeItem('plugin', candidate.agentId, candidate.originalPath, candidate.identifier), keys: [`source:${candidate.agentId}:${candidate.settings.path}`, `resource:${candidate.resourceId}`], prepared: { ...empty(), plugins: [candidate] } })),
    ...prepared.apiKeys.map((candidate) => ({ item: organizeItem('apiKey', candidate.agentId, candidate.originalPath, candidate.keyName), keys: ['apiRegistry'], prepared: { ...empty(), apiKeys: [candidate] } })),
  ]
  // 重命名可能命中另一候选目标，保守保留同批 MCP 的关联。 / A rename can target another candidate, so keep same-batch MCPs together.
  if (decisions.some((decision) => decision.resolution === 'new')) for (const unit of units) if (unit.item.kind === 'mcp') unit.keys.push('mcpRenameBatch')
  // 密钥只读原生配置，先收录再改写配置，避免把所有 Agent 经密钥登记文件串成一组。 / Collect keys before settings writes without coupling all agents through the key registry.
  const orderedUnits = [...units.filter((unit) => unit.item.kind === 'apiKey'), ...units.filter((unit) => unit.item.kind !== 'apiKey')]
  for (const group of relatedGroups(orderedUnits, (unit) => unit.keys)) {
    const items = group.map((unit) => unit.item)
    if (value.blocked) { value.outcomes!.push(...items.map((item) => ({ ...item, status: 'skipped' as const }))); continue }
    const selected: NativePrepareResourceOrganizeResult = {
      mcps: group.flatMap((unit) => unit.prepared.mcps), plugins: group.flatMap((unit) => unit.prepared.plugins), apiKeys: group.flatMap((unit) => unit.prepared.apiKeys),
      conflicts: prepared.conflicts.filter((conflict) => group.some((unit) => unit.prepared.mcps.some((candidate) => conflict.candidateKey === `mcp:${candidate.agentId}:${candidate.originalPath}:${candidate.name}`))),
    }
    let request: NativeResourceOrganizeRequest
    try {
      const requests = participants.filter(({ report }) => items.some((item) => item.agentId === report.agentId)).map(({ report, selectedKinds }) => {
        const adapter = adapterRegistry.get(report.agentId)
        if (!adapter) throw { code: 'unsupported', params: {} }
        const own = { mcps: selected.mcps.filter((item) => item.agentId === report.agentId), plugins: selected.plugins.filter((item) => item.agentId === report.agentId), apiKeys: selected.apiKeys.filter((item) => item.agentId === report.agentId), conflicts: selected.conflicts }
        const writesSettings = own.mcps.some((candidate) => !candidate.userSkip) || own.plugins.some((candidate) => !candidate.userSkip && (candidate.userEnabled || candidate.libraryAction === 'register'))
        return adapter.createResourceOrganizeRequest(report, selectedKinds, backup.backupId, own, decisions, writesSettings && deferredSettingsAgents.has(report.agentId) ? deferredSkills : undefined)
      })
      request = { ...selected, backupId: backup.backupId, prepared: selected, decisions: decisions.filter((decision) => selected.conflicts.some((conflict) => conflict.candidateKey === decision.candidateKey)), nativeWrites: requests.flatMap((request) => request.nativeWrites) }
    } catch (reason) {
      for (const item of items) addIssue(value, operationError(reason), 'execute', 'prepareSettings', item)
      continue
    }
    const result = await guardedCall(() => gateway.organizeResources!(request))
    if (result.ok) {
      value.mcps.push(...result.value.mcps); value.plugins.push(...result.value.plugins); value.apiKeys.push(...result.value.apiKeys.map((key, index) => {
        const candidate = selected.apiKeys.filter((candidate) => candidate.libraryStatus === 'new')[index]
        return { ...key, agentId: candidate?.agentId, originalPath: candidate?.originalPath }
      }))
      mergeReport(value, result.value); value.outcomes!.push(...items.map((item) => ({ ...item, status: 'done' as const })))
    } else failExecutionGroup(value, items, result.error)
  }
  return { ok: true, value }
}
