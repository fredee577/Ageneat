import { overlayDiscoveredResources, type ResourceDiscovery } from './resource-discovery'
import type { ExistingResourceDraft } from '../contracts/project-existing'
import { createConfigurationPlanServices } from './project-write'
import type { GatewayResult } from './ports/native-gateway'
import type { LibraryCatalog } from '../contracts/library'
import type { SharedSkillsOverview, SharedSkillsView, SharedSkillRules, SharedSkillDiscovery, SharedSkillLinkedRemoval } from '../contracts/shared-skills'
import type { ProjectInput, ProjectSnapshot, ProjectPlan, ProjectWriteResult, PendingProject, SkillWriteMode, ProjectConflictResolution } from '../contracts/project-write'
import { configurationResourceDrafts, nativeResourcePresentation, configurationLockSelection } from './configuration-resources'

export interface SharedSkillsGateway {
  discoverSharedSkills(): Promise<GatewayResult<SharedSkillDiscovery>>
  inspectSharedSkillLinks(plan: ProjectPlan): Promise<GatewayResult<SharedSkillLinkedRemoval[]>>
  readSharedSkills(): Promise<GatewayResult<SharedSkillsOverview>>
  prepareSharedSkills(input: ProjectInput): Promise<GatewayResult<ProjectSnapshot>>
  applySharedSkills(plan: ProjectPlan, links: SharedSkillLinkedRemoval[]): Promise<GatewayResult<ProjectWriteResult>>
  pendingSharedSkills(): Promise<GatewayResult<PendingProject | null>>
  resumeSharedSkills(automatic?: boolean): Promise<GatewayResult<ProjectWriteResult>>
  readLibrary(): Promise<GatewayResult<LibraryCatalog>>
}
export interface SharedSkillsServices {
  discover(): Promise<GatewayResult<SharedSkillDiscovery>>
  inspectLinks(plan: ProjectPlan): Promise<GatewayResult<SharedSkillLinkedRemoval[]>>
  loadOverview?(): Promise<GatewayResult<SharedSkillsView>>
  load(): Promise<GatewayResult<SharedSkillsView>>
  prepare(view: SharedSkillsView, selected: string[], modes: Record<string, SkillWriteMode>, actions?: Record<string, ExistingResourceDraft['action']>): Promise<GatewayResult<ProjectPlan>>
  resolve(plan: ProjectPlan, decisions: Record<string, ProjectConflictResolution>): Promise<GatewayResult<ProjectPlan>>
  apply(plan: ProjectPlan, links?: SharedSkillLinkedRemoval[]): Promise<GatewayResult<ProjectWriteResult>>
  recover(): Promise<GatewayResult<void>>
  pending(): Promise<GatewayResult<PendingProject | null>>
  resume(): Promise<GatewayResult<ProjectWriteResult>>
  reveal(path: string): Promise<GatewayResult<void>>
}
export function createSharedSkillsServices(gateway: SharedSkillsGateway, rules: SharedSkillRules, reveal: SharedSkillsServices['reveal'], discovery?: ResourceDiscovery, showModified = false): SharedSkillsServices {
  let recoveryRequest: Promise<GatewayResult<void>> | null = null
  const recover = async (): Promise<GatewayResult<void>> => {
    const pending = await gateway.pendingSharedSkills()
    if (!pending.ok) return pending
    if (!pending.value) return { ok: true, value: undefined }
    const result = await gateway.resumeSharedSkills(true)
    if (!result.ok) {
      const cause = result.error.params.cause
      if (cause && typeof cause === 'object' && 'code' in cause && 'params' in cause) return { ok: false, error: cause as import('../contracts/app-error').AppError }
      return result
    }
    discovery?.invalidate('', 'agentsSharedSkills')
    return { ok: true, value: undefined }
  }
  const writes = createConfigurationPlanServices({
    prepareProject: input => gateway.prepareSharedSkills(input),
    applyProject: plan => gateway.applySharedSkills(plan, []),
    pendingProject: () => gateway.pendingSharedSkills(),
    resumeProject: () => gateway.resumeSharedSkills(),
  }, rules.plan)
  return {
    async discover() {
      if (!discovery) return gateway.discoverSharedSkills()
      const result = await discovery.load('', 'agentsSharedSkills')
      return result.ok ? { ok: true, value: { names: result.value.map(row => row.name).sort(), newNames: result.value.filter(row => !row.discovery?.managed && row.discovery?.status === 'notInLibrary').map(row => row.name).sort() } } : result
    },
    inspectLinks: plan => gateway.inspectSharedSkillLinks(plan),
    async loadOverview() {
      if (!discovery) return this.load()
      const found = await discovery.load('', 'agentsSharedSkills')
      if (!found.ok) return found
      const scan = await discovery.ownership('', 'agentsSharedSkills')
      if (!scan.ok) return scan
      let selection = found.value
      if (showModified) {
        const checked = await discovery.compare('', 'agentsSharedSkills', scan.value.lock, async () => {
          const full = await this.load()
          return full.ok ? { ok: true, value: full.value.selection.concat(full.value.rows.filter(row => !row.managed && row.status === 'modified').map(row => ({ id: row.resourceId, modified: true } as import('../contracts/library').LibraryResource))) } : full
        })
        if (!checked.ok) return checked
        selection = overlayDiscoveredResources(selection, checked.value)
      }
      selection = await discovery.withMetrics('', 'agentsSharedSkills', selection)
      return { ok: true, value: { path: scan.value.skillDirectory ?? '', directoryExists: scan.value.directoryExists ?? found.value.length > 0, inspection: { lock: scan.value.lock ?? null, files: [], resources: [] }, rows: [], modifiedIds: [], library: [], selection } }
    },
    async load() {
      const [overview, catalog] = await Promise.all([gateway.readSharedSkills(), gateway.readLibrary()])
      if (!overview.ok) return overview
      if (!catalog.ok) return catalog
      const { inspection } = overview.value
      const snapshot: ProjectSnapshot = { input: { path: '', agentId: 'agentsSharedSkills', resources: [] }, projectId: 'agentsSharedSkills', files: inspection.files, resources: inspection.resources, lock: inspection.lock, lockHash: null }
      const modifiedIds = rules.modified(snapshot)
      const library = catalog.value.resources.filter(r => r.kind === 'skill' && r.access !== 'readOnly')
      const selected = configurationLockSelection(library, inspection.lock, new Set(modifiedIds), inspection.files)
      if (!selected.ok) return selected
      return { ok: true, value: { ...overview.value, rows: rules.inspect(inspection), modifiedIds, library, selection: selected.value.selection } }
    },
    async prepare(view, selected, modes, actions = {}) {
      const selectedIds = new Set(selected)
      const drafts = configurationResourceDrafts(view.rows, Object.fromEntries(view.rows.map(row => [row.resourceId, actions[row.resourceId] ?? (selectedIds.has(row.resourceId) ? 'retain' : 'remove')])))
      const existingResources = drafts.input
      const resources = [...selected.filter(id => !drafts.nativeIds.has(id)), ...drafts.adopted.map(row => row.resourceId)].map(resourceId => ({ resourceId }))
      const skillModes = Object.fromEntries(resources.filter(({ resourceId }) => resourceId.startsWith('skill/')).map(({ resourceId }) => {
        const row = drafts.native.find(row => row.resourceId === resourceId)
        return [resourceId, row ? nativeResourcePresentation(row, modes[resourceId]).mode : modes[resourceId] ?? 'symlink']
      })) as Record<string, SkillWriteMode>
      return writes.prepareProject({ path: '', agentId: 'agentsSharedSkills', resources, existingResources, skillModes, removedResources: view.inspection.lock?.resources.filter(r => !selectedIds.has(r.resourceId)).map(r => r.resourceId) ?? [] })
    },
    resolve: writes.resolveProjectConflicts,
    apply: (plan, links = []) => gateway.applySharedSkills(plan, links),
    recover() { return recoveryRequest ??= recover().finally(() => { recoveryRequest = null }) },
    pending: () => gateway.pendingSharedSkills(),
    resume: () => gateway.resumeSharedSkills(),
    reveal,
  }
}
