import { prepareResourceCandidates } from './organize-resources'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { ResourceSourceRegistry } from './ports/adapter-registry'
import type { ScanReport, ScanResource, ScanSkill } from '../contracts/scan-result'
import type { SharedSkillScanReport } from '../contracts/shared-skill-source'
import type { NativeGateway } from './ports/native-gateway'

/** 扫描后的只读比对不影响扫描成功；缺少 Library 时资源自然视为 NEW。 / Post-scan read-only matching never blocks scanning; no Library naturally means NEW. */
export async function enrichScanLibraryStatus(
  report: ScanReport,
  adapterRegistry: AdapterRegistry,
  nativeGateway: NativeGateway,
): Promise<ScanReport> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.prepareResources || !nativeGateway.prepareSkills) return report

  const [resources, skills] = await Promise.all([
    prepareResourceCandidates(report, ['mcp', 'plugin', 'apiKey'], adapterRegistry, nativeGateway),
    nativeGateway.prepareSkills(adapter.createSkillOrganizeCandidates(report, 'copy')),
  ])
  if (!resources.ok && !skills.ok) return report

  const mcpStatus = new Map(resources.ok ? resources.value.mcps.map((item) => [item.name, item.libraryStatus]) : [])
  const pluginStatus = new Map(resources.ok ? resources.value.plugins.map((item) => [item.name, item.libraryStatus]) : [])
  const apiKeyStatus = new Map(resources.ok ? resources.value.apiKeys.map((item) => [item.keyName, item.libraryStatus]) : [])
  const skillStatus = new Map(skills.ok ? skills.value.candidates.map((item) => [item.originalPath, item.libraryStatus]) : [])

  return {
    ...report,
    resources: report.resources.map((resource) => withLibraryStatus(resource, mcpStatus, pluginStatus, apiKeyStatus, skillStatus)),
  }
}

export async function enrichSharedSkillLibraryStatus(
  report: SharedSkillScanReport,
  resourceSourceRegistry: ResourceSourceRegistry,
  nativeGateway: NativeGateway,
): Promise<SharedSkillScanReport> {
  const adapter = resourceSourceRegistry.get(report.sourceId)
  if (!adapter || !nativeGateway.prepareSkills) return report
  const result = await nativeGateway.prepareSkills(adapter.createSkillOrganizeCandidates(report, 'copy'))
  if (!result.ok) return report
  const status = new Map(result.value.candidates.map((item) => [item.originalPath, item.libraryStatus]))
  return { ...report, resources: report.resources.map((resource) => withSkillLibraryStatus(resource, status)) }
}

function withLibraryStatus(
  resource: ScanResource,
  mcpStatus: ReadonlyMap<string, 'new' | 'existing'>,
  pluginStatus: ReadonlyMap<string, 'new' | 'existing'>,
  apiKeyStatus: ReadonlyMap<string, 'new' | 'existing'>,
  skillStatus: ReadonlyMap<string, 'new' | 'existing'>,
): ScanResource {
  if (resource.kind === 'instruction') return resource
  if (resource.kind === 'skill') return withSkillLibraryStatus(resource, skillStatus)
  if (resource.kind === 'mcp') return { ...resource, libraryStatus: mcpStatus.get(resource.name) }
  if (resource.kind === 'plugin') return { ...resource, libraryStatus: pluginStatus.get(resource.name) }
  return { ...resource, libraryStatus: apiKeyStatus.get(resource.name) }
}

function withSkillLibraryStatus(resource: ScanSkill, statuses: ReadonlyMap<string, 'new' | 'existing'>): ScanSkill {
  const status = [...statuses.entries()].find(([path]) => resource.sourcePath.endsWith(`/${path}`))?.[1]
  return { ...resource, libraryStatus: status }
}
