import type { ProjectPlan } from '../contracts/project-write'

export function configurationChanges(plan: ProjectPlan) {
  const previousIds = new Set(plan.snapshot.lock?.resources.map((resource) => resource.resourceId))
  const nextIds = new Set(plan.resources.map((resource) => resource.resourceId))
  const nativeIds = new Set(plan.snapshot.input.existingResources?.map(resource => resource.resourceId))
  const pluginDraft = plan.snapshot.input.pluginRemoval
  const pluginWrite = plan.writes.find(write => write.path === pluginDraft?.path)
  const pluginOutput = plan.snapshot.lock?.outputs.find(output => output.path === pluginDraft?.path)
  const previousPluginKeys = pluginWrite?.pluginKeys !== undefined ? pluginOutput?.pluginKeys ?? [] : pluginOutput?.ownedKeys ?? []
  const adoptedPlugins = pluginDraft?.retainedIdentifiers?.filter(id => !previousPluginKeys.includes(id)).length ?? 0
  return ['instruction', 'skill', 'mcp', 'plugin'].map((kind) => ({
    kind,
    added: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && !previousIds.has(id) && !nativeIds.has(id)).length,
    adopted: [...nextIds].filter(id => id.startsWith(`${kind}/`) && !previousIds.has(id) && nativeIds.has(id)).length + (kind === 'plugin' ? adoptedPlugins : 0),
    removed: (plan.snapshot.input.existingResources?.filter(r => r.kind === kind && r.action === 'remove').length ?? 0) + [...previousIds].filter((id) => id.startsWith(`${kind}/`) && !nextIds.has(id)).length + (kind === 'plugin' ? plan.snapshot.input.pluginRemoval?.identifiers.length ?? 0 : 0),
    retained: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && previousIds.has(id)).length,
  })).filter((change) => change.added || change.adopted || change.removed || change.retained)
}

export function isReapplyOnly(plan: ProjectPlan): boolean {
  // 资源引用未变时，Copy/Symlink 切换仍是需要提交的实际变更。 / Mode changes require Apply even when resource references are unchanged.
  const skillModeChanged = plan.skills.some(skill => skill.resourceId && !skill.keepExisting && skill.mode !== (plan.snapshot.lock?.outputs.find(output => output.path === skill.path)?.mode ?? 'copy'))
  // 改指也是实际变更；复用快照，不额外扫描或改变 Modified 语义。 / Relinking is a real change; reuse snapshots without rescanning or redefining Modified.
  const skillTargetChanged = plan.skills.some(skill => {
    if (!skill.resourceId || skill.keepExisting || skill.mode !== 'symlink') return false
    const source = plan.snapshot.resources.find(resource => resource.resourceId === skill.resourceId)?.files[0]
    const current = plan.snapshot.files.find(file => file.path === skill.path)
    return Boolean(source && current && current.directTarget !== source.path)
  })
  return !skillModeChanged && !skillTargetChanged && !plan.snapshot.input.existingResources?.some(r => r.action !== 'retain' || plan.resources.some(ref => ref.resourceId === r.resourceId)) && !plan.snapshot.input.pluginState?.changes.length && configurationChanges(plan).every((change) => !change.added && !change.adopted && !change.removed)
}

