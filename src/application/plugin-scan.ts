import type { AgentId } from '../domain/agent'
import type { ScanReport, ScanPlugin } from '../contracts/scan-result'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { AppError } from '../contracts/app-error'
import { scanUserResourceStage } from './resource-scan'
import { resolveResourcePolicy } from './resource-policy'

export interface PluginScanRow {
  id: string; agentId: AgentId; name: string; description: string; path: string; identifier: string; readOnly: boolean
  status: 'new' | 'inLibrary' | 'archived' | 'imported' | 'failed' | 'invalid'; selected: boolean; tags: string[]; error?: AppError
}
export interface PluginScanResult { rows: PluginScanRow[]; tags: string[]; failures: { agentId: AgentId; error: AppError }[] }
export interface PluginScanServices {
  removal?: import('./plugin-removal').PluginRemovalServices
  cancel?(): void
  supports(agentId: AgentId): boolean
  scan(agentIds: AgentId[]): Promise<GatewayResult<PluginScanResult>>
  importSelected(rows: PluginScanRow[], update: (row: PluginScanRow) => void): Promise<void>
}
const failed = (): AppError => ({ code: 'operationFailed', params: {} })

export function createPluginScanServices(adapters: AdapterRegistry, gateway: NativeGateway, policies: ResourcePolicies): PluginScanServices {
  let cancelled = false
  const sources = new Map<string, { report: ScanReport; resource: ScanPlugin }>()
  const supports = (agentId: AgentId) => Boolean(adapters.get(agentId)?.pluginConfigurationPath) && resolveResourcePolicy({ agentId, kind: 'plugin', scope: 'user' }, policies).scan
  async function resolve(report: ScanReport, resource: ScanPlugin) {
    const adapter = adapters.get(report.agentId)!
    const intent = adapter.createResourceOrganizePreparationRequest({ ...report, resources: [resource] }, ['plugin'], 'libraryOnly')
    if (!intent.plugins.length || !gateway.readSourceSnapshots) throw Error('Missing source')
    const snapshots = await gateway.readSourceSnapshots(adapter.resourceSourceReferences(intent))
    if (!snapshots.ok) throw snapshots.error
    const candidate = adapter.resolveResourceSources(intent, snapshots.value).plugins[0]
    if (!candidate) throw Error('Missing plugin')
    return candidate
  }
  return {
    supports,
    cancel() { cancelled = true },
    async scan(agentIds) {
      cancelled = false
      sources.clear()
      try {
        const catalog = await gateway.readLibrary!()
        if (!catalog.ok) return catalog
        const known = new Map(catalog.value.resources.map(resource => [resource.id, resource]))
        const rows = new Map<string, PluginScanRow>(), failures: PluginScanResult['failures'] = []
        for (const agentId of [...new Set(agentIds)].filter(supports)) {
          if (cancelled) break
          const scanned = await scanUserResourceStage(agentId, 'plugin', adapters, gateway)
          if (!scanned.ok) { failures.push({ agentId, error: scanned.error }); continue }
          if (scanned.value.rootAvailable && !scanned.value.skippedPaths?.length) {
            for (const resource of catalog.value.resources.filter(r => r.kind === 'plugin' && r.id.startsWith(`plugin/${agentId}/`))) {
              const source = await gateway.readPluginSource?.(resource.id, resource.path)
              if (!source?.ok || scanned.value.resources.some(r => r.kind === 'plugin' && r.id === `plugin:${source.value.identifier}`)) continue
              rows.set(resource.id, { id: resource.id, agentId, name: resource.name, description: resource.description, path: resource.path, identifier: source.value.identifier, readOnly: resource.access === 'readOnly', status: 'invalid', selected: false, tags: resource.tags })
            }
          }
          for (const resource of scanned.value.resources) {
            if (cancelled) break
            if (resource.kind !== 'plugin') continue
            try {
              const candidate = await resolve(scanned.value, resource)
              const policy = resolveResourcePolicy({ agentId, scope: 'user', kind: 'plugin', resourceId: `plugin:${candidate.identifier}` }, policies)
              if (!policy.scan || !policy.import) continue
              const existing = known.get(candidate.libraryResourceId)
              const row: PluginScanRow = { id: candidate.libraryResourceId, agentId, name: resource.name, description: resource.description ?? '', path: resource.sourcePath, identifier: candidate.identifier, readOnly: policy.access === 'readOnly', status: existing ? existing.archivedAt ? 'archived' : 'inLibrary' : 'new', selected: !existing, tags: existing?.tags ?? [] }
              if (!rows.has(row.id)) { rows.set(row.id, row); sources.set(row.id, { report: scanned.value, resource }) }
            } catch { failures.push({ agentId, error: { code: 'scanFailed', params: { name: resource.name } } }) }
          }
        }
        return { ok: true, value: { rows: [...rows.values()], tags: [...new Set(catalog.value.resources.flatMap(resource => resource.tags))], failures } }
      } catch { return { ok: false, error: failed() } }
    },
    async importSelected(rows, update) {
      cancelled = false
      for (const row of rows.filter(row => row.selected && ['new', 'failed'].includes(row.status))) {
        if (cancelled) break
        try {
          const source = sources.get(row.id)
          if (!source || !gateway.importLibraryOnly) throw Error('Missing source')
          // 入库前重新读取来源与目录，已存在或归档的记录不覆盖。 / Refresh sources and catalog; never overwrite existing or archived records.
          const catalog = await gateway.readLibrary!()
          if (!catalog.ok) { update({ ...row, status: 'failed', error: catalog.error }); continue }
          const existing = catalog.value.resources.find(resource => resource.id === row.id)
          if (existing) { update({ ...row, status: existing.archivedAt ? 'archived' : 'inLibrary', selected: false, tags: existing.tags }); continue }
          const candidate = await resolve(source.report, source.resource)
          if (candidate.libraryResourceId !== row.id || candidate.identifier !== row.identifier) throw Error('Source changed')
          if (cancelled) break
          const imported = await gateway.importLibraryOnly({ kind: 'plugin', candidate })
          if (!imported.ok) { update({ ...row, status: 'failed', error: imported.error }); continue }
          let error: AppError | undefined
          if (row.tags.length && !row.readOnly) {
            try {
              const latest = await gateway.readLibrary!()
              const resource = latest.ok && latest.value.resources.find(resource => resource.id === row.id)
              if (resource) { const saved = await gateway.saveLibraryTags!({ resourceId: row.id, path: resource.path, expectedTags: [], tags: row.tags }); if (!saved.ok) error = saved.error }
              else error = failed()
            } catch { error = failed() }
          }
          update({ ...row, status: 'imported', selected: false, error })
        } catch { update({ ...row, status: 'failed', error: failed() }) }
      }
    },
  }
}
