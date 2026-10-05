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
    return file?.hash != null && (file.hash !== output.hash || file.executable !== output.executable)
  }).map(output => output.path)
  const retainedPaths = new Set(modifiedPaths)
  let resources = snapshot.input.resources.filter(resource => !pathsFor(resource.resourceId).some(path => retainedPaths.has(path)))
  const retainReferences = (path: string) => {
    resources = resources.filter(resource => !pathsFor(resource.resourceId).includes(path))
    resources.push(...(snapshot.lock?.resources.filter(resource => pathsFor(resource.resourceId).includes(path)) ?? []))
  }
  modifiedPaths.forEach(retainReferences)
  const conflicts: ProjectConflict[] = []
  return {
    conflicts, modifiedPaths, retainedPaths,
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

export function planInstruction(snapshot: ProjectSnapshot, path: string, state: ReturnType<typeof configurationConflicts>, write: (path: string, bytes: number[], executable?: boolean, ownedKeys?: string[]) => void) {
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
      write(path, [...encoder.encode(`${existing}${existing ? existing.endsWith('\n') ? '\n' : '\n\n' : ''}${render(additions)}`)], false, [appendOnlyInstructionKey])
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
    if (target.hash !== null && !owned && target.hash !== resource.files[0]?.hash) {
      const resolution = state.decide({ id: `skill:${path}`, kind: 'skill', path, resourceId: resource.resourceId })
      if (!resolution) continue
      if (resolution === 'keep') { state.exclude(resource.resourceId); continue }
    }
    skills.push({ resourceId: resource.resourceId, path, replace: true })
  }
  for (const output of previous) if (!selected.has(output.path) && !state.blocked(output.path)) skills.push({ resourceId: null, path: output.path, replace: true })
  return skills
}
