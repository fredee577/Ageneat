import type { ScanReport, ScanResource, ScanResourceKind } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { NativeSkillOrganizeCandidate } from '../contracts/skill-organize'
import type { LibraryOnlyRequest } from '../contracts/library-only'
import type { AdapterRegistry, ResourceSourceRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'

const libraryOnlyKinds: readonly ScanResourceKind[] = ['skill', 'mcp', 'plugin', 'apiKey']

export function isLibraryOnlyCandidate(resource: ScanResource): boolean {
  return resource.kind !== 'instruction' && libraryOnlyKinds.includes(resource.kind) && resource.libraryStatus !== 'existing'
}

/** 输入已按 policy 过滤；只处理未选项，执行时重新读取来源与 Library。 / Policy-filtered, unselected inputs; refresh sources and Library at execution. */
export async function importUnselectedResources(
  participants: readonly { report: ScanReport; selectedKinds: readonly ScanResourceKind[] }[],
  shared: SharedSkillScanReport | undefined,
  adapters: AdapterRegistry, sources: ResourceSourceRegistry, gateway: NativeGateway,
): Promise<void> {
  if (!gateway.importLibraryOnly) return
  try { if (!(await gateway.initializeAgeneatData()).ok) return }
  catch { return }
  let storageUnavailable = false
  const write = async (request: LibraryOnlyRequest) => {
    if (storageUnavailable) return
    try {
      const result = await gateway.importLibraryOnly!(request)
      storageUnavailable = !result.ok && result.error.params.reason === 'libraryOnlyStorageUnavailable'
    } catch { /* 单项入库失败保持静默。 / Keep individual import failures silent. */ }
  }
  const skills = async (candidates: readonly NativeSkillOrganizeCandidate[]) => {
    for (const { agentId, originalPath, expectedEntryType } of candidates) {
      await write({ kind: 'skill', candidate: { agentId, originalPath, expectedEntryType } })
    }
  }
  for (const { report, selectedKinds } of participants) {
    const adapter = adapters.get(report.agentId)
    if (!adapter || storageUnavailable) continue
    for (const resource of report.resources) {
      if (storageUnavailable) break
      if (!isLibraryOnlyCandidate(resource) || selectedKinds.includes(resource.kind)) continue
      try {
        const own = { ...report, resources: [resource] }
        if (resource.kind === 'skill') {
          await skills(adapter.createSkillOrganizeCandidates(own, 'copy').candidates)
          continue
        }
        if (!gateway.readSourceSnapshots) continue
        const intent = adapter.createResourceOrganizePreparationRequest(own, [resource.kind])
        const snapshots = await gateway.readSourceSnapshots(adapter.resourceSourceReferences(intent))
        if (!snapshots.ok) continue
        const resolved = adapter.resolveResourceSources(intent, snapshots.value)
        for (const candidate of resolved.mcps) await write({ kind: 'mcp', candidate })
        for (const candidate of resolved.plugins) await write({ kind: 'plugin', candidate })
        for (const candidate of resolved.apiKeys) await write({ kind: 'apiKey', candidate })
      } catch { /* 不影响其他候选及正常完成。 / Do not interrupt other candidates or completion. */ }
    }
  }
  if (shared?.agentsRootAvailable && !storageUnavailable) {
    for (const resource of shared.resources) {
      if (!isLibraryOnlyCandidate(resource)) continue
      try { await skills(sources.get(shared.sourceId)?.createSkillOrganizeCandidates({ ...shared, resources: [resource] }, 'copy').candidates ?? []) }
      catch { /* 单项失败静默继续。 / Continue silently after an item fails. */ }
    }
  }
}
