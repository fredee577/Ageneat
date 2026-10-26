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
  resumeSharedSkills(): Promise<GatewayResult<ProjectWriteResult>>
  readLibrary(): Promise<GatewayResult<LibraryCatalog>>
}
export interface SharedSkillsServices {
  discover(): Promise<GatewayResult<SharedSkillDiscovery>>
  inspectLinks(plan: ProjectPlan): Promise<GatewayResult<SharedSkillLinkedRemoval[]>>
  load(): Promise<GatewayResult<SharedSkillsView>>
  prepare(view: SharedSkillsView, selected: string[], modes: Record<string, SkillWriteMode>, actions?: Record<string, ExistingResourceDraft['action']>): Promise<GatewayResult<ProjectPlan>>
  resolve(plan: ProjectPlan, decisions: Record<string, ProjectConflictResolution>): Promise<GatewayResult<ProjectPlan>>
  apply(plan: ProjectPlan, links?: SharedSkillLinkedRemoval[]): Promise<GatewayResult<ProjectWriteResult>>
  pending(): Promise<GatewayResult<PendingProject | null>>
  resume(): Promise<GatewayResult<ProjectWriteResult>>
  reveal(path: string): Promise<GatewayResult<void>>
}
export function createSharedSkillsServices(gateway: SharedSkillsGateway, rules: SharedSkillRules, reveal: SharedSkillsServices['reveal']): SharedSkillsServices {
  const writes = createConfigurationPlanServices({
    prepareProject: input => gateway.prepareSharedSkills(input),
    applyProject: plan => gateway.applySharedSkills(plan, []),
    pendingProject: () => gateway.pendingSharedSkills(),
    resumeProject: () => gateway.resumeSharedSkills(),
  }, rules.plan)
  return {
    discover: () => gateway.discoverSharedSkills(),
    inspectLinks: plan => gateway.inspectSharedSkillLinks(plan),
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
    pending: () => gateway.pendingSharedSkills(),
    resume: () => gateway.resumeSharedSkills(),
    reveal,
  }
}
