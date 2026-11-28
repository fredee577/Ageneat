import type { ProjectPlan } from '../contracts/project-write'

function instructionWrites(plan: ProjectPlan) {
  const paths = plan.snapshot.input.instructionFiles?.map(file => file.path) ?? [plan.snapshot.input.instruction?.path]
  return plan.writes.filter(write => {
    if (!paths.includes(write.path)) return false
    const before = plan.snapshot.files.find(file => file.path === write.path)?.bytes ?? null
    return before === null || write.bytes === null ? before !== write.bytes
      : before.length !== write.bytes.length || before.some((byte, index) => byte !== write.bytes![index])
  })
}
function instructionChanged(plan: ProjectPlan): boolean { return instructionWrites(plan).length > 0 }

export function configurationChanges(plan: ProjectPlan) {
  const changedInstruction = instructionChanged(plan)

  const previousIds = new Set(plan.snapshot.lock?.resources.map((resource) => resource.resourceId))
  const nextIds = new Set(plan.resources.map((resource) => resource.resourceId))
  const nativeIds = new Set(plan.snapshot.input.existingResources?.map(resource => resource.resourceId))
  const pluginDraft = plan.snapshot.input.pluginRemoval
  const pluginWrite = plan.writes.find(write => write.path === pluginDraft?.path)
  const pluginOutput = plan.snapshot.lock?.outputs.find(output => output.path === pluginDraft?.path)
  const previousPluginKeys = pluginWrite?.pluginKeys !== undefined ? pluginOutput?.pluginKeys ?? [] : pluginOutput?.ownedKeys ?? []
  const adoptedPlugins = pluginDraft?.retainedIdentifiers?.filter(id => !previousPluginKeys.includes(id)).length ?? 0
  return ['instruction', 'skill', 'mcp', 'plugin'].map((kind) => {
    if (kind === 'instruction' && plan.snapshot.input.instructionFiles) {
      const writes = instructionWrites(plan)
      return { kind, added: writes.filter(write => write.bytes !== null && plan.snapshot.files.find(file => file.path === write.path)?.hash === null).length,
        updated: writes.filter(write => write.bytes !== null && plan.snapshot.files.find(file => file.path === write.path)?.hash != null).length,
        removed: writes.filter(write => write.bytes === null).length, adopted: 0, retained: 0 }
    }
    return ({
    kind,
    added: kind === 'instruction' && changedInstruction ? Math.max(1, plan.snapshot.input.resources.filter(ref => ref.resourceId.startsWith('instruction/')).length) : [...nextIds].filter((id) => id.startsWith(`${kind}/`) && !previousIds.has(id) && !nativeIds.has(id)).length,
    adopted: [...nextIds].filter(id => id.startsWith(`${kind}/`) && !previousIds.has(id) && nativeIds.has(id)).length + (kind === 'plugin' ? adoptedPlugins : 0),
    removed: (kind === 'instruction' && changedInstruction && (plan.snapshot.input.instruction?.removed || plan.snapshot.input.instruction?.keepExisting === false) && plan.snapshot.input.instruction.expectedHash !== null ? 1 : 0) + (plan.snapshot.input.existingResources?.filter(r => r.kind === kind && r.action === 'remove').length ?? 0) + [...previousIds].filter((id) => id.startsWith(`${kind}/`) && !nextIds.has(id)).length + (kind === 'plugin' ? plan.snapshot.input.pluginRemoval?.identifiers.length ?? 0 : 0),
    retained: [...nextIds].filter((id) => id.startsWith(`${kind}/`) && previousIds.has(id)).length,
  })}).filter((change) => change.added || change.adopted || change.removed || change.retained || change.updated)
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
  // Instruction 不持久化资源引用，必须比较计划写入与当前文件。 / Instructions have no persistent references; compare planned bytes with the current file.
  return !instructionChanged(plan) && !skillModeChanged && !skillTargetChanged && !plan.snapshot.input.existingResources?.some(r => r.action !== 'retain' || plan.resources.some(ref => ref.resourceId === r.resourceId)) && !plan.snapshot.input.pluginState?.changes.length && configurationChanges(plan).every((change) => !change.added && !change.adopted && !change.removed && !change.updated)
}

