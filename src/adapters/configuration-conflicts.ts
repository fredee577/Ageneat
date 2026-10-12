import type { ProjectConflict, ProjectConflictResolution, ProjectPlan, ProjectSnapshot, ProjectWrite } from '../contracts/project-write'

export const appendOnlyInstructionKey = '__ageneat_append_only_instruction__'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export function sameContent(left: unknown, right: unknown): boolean {
  const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, normalize(item)])) : value
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right))
}

// 路径由 Adapter 提供；保留项沿用旧引用及基线，不收编外部修改。 / Adapters supply paths; retained items keep prior references and baselines.
export function configurationConflicts(snapshot: ProjectSnapshot, decisions: Readonly<Record<string, ProjectConflictResolution>>, pathsFor: (resourceId: string) => string[]) {
  const previous = snapshot.lock?.outputs ?? []
  const modifiedPaths = previous.filter(output => {
    const file = snapshot.files.find(file => file.path === output.path)
    if (output.mode === 'symlink') return file?.hash != null && file.target !== output.target
    return !!output.hash && !output.entries?.length && file?.hash != null && (file.hash !== (output.expectedHash ?? output.hash))
  }).map(output => output.path)
  const modifiedSharedPaths = new Set(previous.filter(output => output.hash && output.entries?.length && snapshot.files.some(file => file.path === output.path && file.hash != null && file.hash !== (output.expectedHash ?? output.hash))).map(output => output.path))
  const retainedPaths = new Set(modifiedPaths)
  let resources = snapshot.input.resources.filter(resource => !pathsFor(resource.resourceId).some(path => retainedPaths.has(path)))
  const retainReferences = (path: string) => {
    resources = resources.filter(resource => !pathsFor(resource.resourceId).includes(path))
    resources.push(...(snapshot.lock?.resources.filter(resource => pathsFor(resource.resourceId).includes(path)) ?? []))
  }
  modifiedPaths.forEach(retainReferences)
  // Plugin 不跟踪内容变化；其他资源继续按各自基线保护。 / Plugins do not track content changes; other resources retain baseline protection.
  const sharedProtected = (id: string) => !id.startsWith('mcp/') && !id.startsWith('plugin/') && pathsFor(id).some(path => modifiedSharedPaths.has(path))
  resources = resources.filter(resource => !sharedProtected(resource.resourceId))
  resources.push(...(snapshot.lock?.resources.filter(resource => sharedProtected(resource.resourceId)) ?? []))
  const conflicts: ProjectConflict[] = []
  return {
    conflicts, modifiedPaths, retainedPaths, modifiedSharedPaths,
    blocked: (path: string) => retainedPaths.has(path),
    keep(path: string) { if (previous.some(output => output.path === path)) retainedPaths.add(path); retainReferences(path) },
    exclude(resourceId: string) { resources = resources.filter(resource => resource.resourceId !== resourceId) },
    retainInstructions() {
      const prior = snapshot.lock?.resources.filter(resource => resource.resourceId.startsWith('instruction/')) ?? []
      const ids = new Set(prior.map(resource => resource.resourceId))
      let order = 0
      resources = [...prior, ...resources.filter(resource => !ids.has(resource.resourceId))].map(resource => resource.resourceId.startsWith('instruction/') ? { ...resource, order: order++ } : resource)
    },
    decide(conflict: Omit<ProjectConflict, 'resolutions'>, append = false) {
      const resolution = decisions[conflict.id]
      const resolutions: ProjectConflictResolution[] = append ? ['append', 'keep', 'replace'] : ['keep', 'replace']
      if (!resolution || !resolutions.includes(resolution)) { conflicts.push({ ...conflict, resolutions }); return undefined }
      return resolution
    },
    finish(writes: ProjectWrite[], skills: ProjectPlan['skills']): ProjectPlan {
      return { snapshot, writes: writes.filter(write => !retainedPaths.has(write.path)), skills: skills.filter(skill => !retainedPaths.has(skill.path)), resources, conflicts, retainedPaths: [...retainedPaths] }
    },
  }
}

export function planInstruction(snapshot: ProjectSnapshot, path: string, state: ReturnType<typeof configurationConflicts>, write: (path: string, bytes: number[], ownedKeys?: string[]) => void) {
  if (state.blocked(path)) return
  const target = snapshot.files.find(file => file.path === path)!
  const output = snapshot.lock?.outputs.find(output => output.path === path)
  const instructions = snapshot.resources.filter(resource => resource.kind === 'instruction').sort((a, b) =>
    (snapshot.input.resources.find(resource => resource.resourceId === a.resourceId)?.order ?? 0) - (snapshot.input.resources.find(resource => resource.resourceId === b.resourceId)?.order ?? 0))
  const render = (items: typeof instructions) => items.map(resource => decoder.decode(new Uint8Array(resource.files[0].bytes ?? [])).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()).join('\n\n') + '\n'
  const appendOnly = output?.ownedKeys.includes(appendOnlyInstructionKey)
  const prior = new Set(snapshot.lock?.resources.filter(resource => resource.resourceId.startsWith('instruction/')).map(resource => resource.resourceId))
  const additions = appendOnly ? instructions.filter(resource => !prior.has(resource.resourceId)) : instructions
  if (appendOnly && !additions.length) { state.keep(path); return }
  if (!instructions.length) return
  const content = render(instructions)
  const existing = decoder.decode(new Uint8Array(target.bytes ?? []))
  if (target.bytes !== null && (appendOnly || !output) && existing !== content) {
    const resolution = state.decide({ id: `instruction:${path}`, kind: 'instruction', path }, true)
    if (!resolution) return
    if (resolution === 'keep') { state.keep(path); return }
    if (resolution === 'append') {
      write(path, [...encoder.encode(`${existing}${existing ? existing.endsWith('\n') ? '\n' : '\n\n' : ''}${render(additions)}`)], [appendOnlyInstructionKey])
      state.retainInstructions()
      return
    }
  }
  write(path, [...encoder.encode(content)])
}

export function planSkills(snapshot: ProjectSnapshot, rootPath: string, state: ReturnType<typeof configurationConflicts>, protectedKind: boolean): ProjectPlan['skills'] {
  if (protectedKind) return []
  const previous = snapshot.lock?.outputs.filter(output => output.path.startsWith(`${rootPath}/`)) ?? []
  const skills: ProjectPlan['skills'] = []
  const selected = new Set<string>()
  for (const resource of snapshot.resources.filter(resource => resource.kind === 'skill')) {
    const path = `${rootPath}/${resource.resourceId.slice('skill/'.length)}`
    selected.add(path)
    if (state.blocked(path)) continue
    const target = snapshot.files.find(file => file.path === path)!
    const owned = previous.find(output => output.path === path)
    if (target.hash !== null && !owned && target.hash !== resource.files[0]?.hash && !(target.target && target.target === resource.files[0]?.path)) {
      const resolution = state.decide({ id: `skill:${path}`, kind: 'skill', path, resourceId: resource.resourceId })
      if (!resolution) continue
      if (resolution === 'keep') { skills.push({ resourceId: resource.resourceId, path, replace: false, keepExisting: true }); continue }
    }
    skills.push({ resourceId: resource.resourceId, path, replace: true, mode: snapshot.input.skillModes?.[resource.resourceId] ?? owned?.mode ?? 'copy' })
  }
  for (const output of previous) if (!selected.has(output.path) && !state.blocked(output.path)) skills.push({ resourceId: null, path: output.path, replace: true })
  return skills
}

// 原生字段解释由 Adapter 提供；共用层只比较固定基准。 / Adapters decode native fields; shared logic compares pinned baselines.
export function entryValue(document: unknown, keys: string[]): unknown {
  return keys.reduce<unknown>((value, key) => value && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined, document)
}
export function modifiedConfigurationResources(snapshot: ProjectSnapshot, pathsFor: (id: string) => string[], decode: (file: import('../contracts/project-write').ProjectFile) => unknown): string[] {
  const changed = new Set<string>()
  for (const output of snapshot.lock?.outputs ?? []) {
    const current = snapshot.files.find(file => file.path === output.path)
    if (current?.hash == null) continue
    if (output.mode === 'symlink') {
      if (current.target !== output.target) for (const ref of snapshot.lock?.resources ?? []) if (pathsFor(ref.resourceId).includes(output.path)) changed.add(ref.resourceId)
    } else if (output.entries?.length) {
      if (output.hash && current.hash !== (output.expectedHash ?? output.hash)) {
        for (const ref of snapshot.lock?.resources ?? []) if (!ref.resourceId.startsWith('plugin/') && !ref.resourceId.startsWith('mcp/') && pathsFor(ref.resourceId).includes(output.path)) changed.add(ref.resourceId)
      }
      const document = decode(current)
      for (const entry of output.entries) {
        const value = entryValue(document, entry.keyPath)
        if (value !== undefined && !sameContent(value, entry.value)) changed.add(entry.resourceId)
      }
    } else if (output.hash && current.hash !== (output.expectedHash ?? output.hash)) {
      for (const ref of snapshot.lock?.resources ?? []) if (!ref.resourceId.startsWith('plugin/') && pathsFor(ref.resourceId).includes(output.path)) changed.add(ref.resourceId)
    }
  }
  return [...changed]
}
export function mcpEntryState(snapshot: ProjectSnapshot, path: string, field: string, current: Record<string, unknown>) {
  const previous = snapshot.lock?.outputs.find(output => output.path === path)?.entries ?? []
  const entries: import('../contracts/project-write').ConfigurationEntryBaseline[] = []
  const kept = new Set<string>()
  for (const entry of previous) {
    const name = entry.keyPath[1]
    if (Object.hasOwn(current, name) && !sameContent(current[name], entry.value)) { entries.push(entry); kept.add(name) }
  }
  return {
    entries, kept,
    record(resourceId: string, name: string, value: unknown) {
      entries.push({ resourceId, keyPath: [field, name], value })
    },
    preserveReferences(resources: import('../contracts/preset').PresetResourceReference[]) {
      for (const entry of entries.filter(entry => kept.has(entry.keyPath[1]))) {
        if (!resources.some(ref => ref.resourceId === entry.resourceId)) {
          const ref = snapshot.lock?.resources.find(ref => ref.resourceId === entry.resourceId)
          if (ref) resources.push(ref)
        }
      }
    },
  }
}
