import type { ProjectPlan, ProjectSnapshot, ProjectWrite } from '../../contracts/project-write'
import type { AppError } from '../../contracts/app-error'

export const projectInstructionPath = '.claude/CLAUDE.md'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
function fail(reason: string, path: string): never { throw { code: 'preconditionFailed', params: { reason, path } } satisfies AppError }
function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalidFile', path)
  return value as Record<string, unknown>
}
function parse(bytes: number[] | null, path: string): Record<string, unknown> {
  try { return bytes ? object(JSON.parse(decoder.decode(new Uint8Array(bytes))), path) : {} }
  catch { return fail('invalidFile', path) }
}
function key(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim() || ['__proto__', 'constructor', 'prototype'].includes(value)) fail('invalidFile', path)
  return value
}
function body(bytes: number[]): string {
  return decoder.decode(new Uint8Array(bytes)).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}
function skillRoot(path: string): string | null {
  const parts = path.split('/')
  return parts.length >= 3 && parts[0] === '.claude' && parts[1] === 'skills' && parts[2] ? parts.slice(0, 3).join('/') : null
}
function skillRoots(snapshot: ProjectSnapshot): Set<string> {
  return new Set((snapshot.lock?.outputs ?? []).map((output) => skillRoot(output.path)).filter((path): path is string => Boolean(path)))
}

export function createProjectPlan(snapshot: ProjectSnapshot, _decisions: Readonly<Record<string, import('../../contracts/project-write').ProjectConflictResolution>> = {}, scope: import('../../contracts/project-write').ConfigurationScope = 'project', protectedKinds: readonly string[] = []): ProjectPlan {
  const writes = new Map<string, ProjectWrite>()
  const previous = snapshot.lock?.outputs ?? []
  const current = (path: string) => snapshot.files.find((file) => file.path === path) ?? fail('invalidFile', path)
  const previousSkillRoots = skillRoots(snapshot)
  for (const output of previous) {
    if (skillRoot(output.path)) continue
    const file = current(output.path)
    if (file.hash !== output.hash || file.executable !== output.executable) fail('fileChanged', output.path)
  }
  const write = (path: string, bytes: number[] | null, executable = false, ownedKeys: string[] = []) => {
    if (writes.has(path)) fail('resourceConflict', path)
    writes.set(path, { path, bytes, executable, ownedKeys })
  }
  const instructions = snapshot.resources.filter((r) => r.kind === 'instruction' && !protectedKinds.includes('instruction')).sort((a, b) =>
    snapshot.input.resources.find((r) => r.resourceId === a.resourceId)!.order! - snapshot.input.resources.find((r) => r.resourceId === b.resourceId)!.order!)
  if (instructions.length) {
    const path = projectInstructionPath
    if (current(path).bytes !== null && !previous.some((o) => o.path === path)) fail('unmanagedFile', path)
    write(path, [...encoder.encode(instructions.map((r) => body(r.files[0].bytes!)).join('\n\n') + '\n')])
  }
  const nativeGroups = [
    { kind: 'plugin', path: '.claude/settings.json', field: 'enabledPlugins' },
    { kind: 'mcp', path: scope === 'user' ? '.claude.json' : '.mcp.json', field: 'mcpServers' },
  ] as const
  for (const { kind, path, field } of nativeGroups) {
    if (protectedKinds.includes(kind)) {
      const owned = previous.find(output => output.path === path)
      if (owned) write(path, current(path).bytes, owned.executable, owned.ownedKeys)
      continue
    }
    const selected = snapshot.resources.filter((r) => r.kind === kind)
    const ownedKeys = previous.find((o) => o.path === path)?.ownedKeys ?? []
    if (!selected.length && !previous.some((o) => o.path === path)) continue
    const document = parse(current(path).bytes, path)
    const entries = document[field] === undefined ? {} : object(document[field], path)
    for (const owned of ownedKeys) {
      key(owned, path)
      if (kind === 'plugin') entries[owned] = false
      else delete entries[owned]
    }
    const selectedKeys = new Set<string>()
    for (const resource of selected) {
      const meta = parse(resource.files.find((f) => f.path === 'resource-meta.json')?.bytes ?? null, resource.resourceId)
      const spec = object(meta.spec, resource.resourceId)
      const name = key(kind === 'plugin' ? spec.identifier : meta.name ?? resource.resourceId.slice('mcp/'.length), resource.resourceId)
      if (selectedKeys.has(name)) fail('resourceConflict', name)
      selectedKeys.add(name)
      const value = kind === 'plugin' ? true : object(spec.connection, resource.resourceId)
      if (kind === 'mcp' && typeof (value as Record<string, unknown>).command !== 'string' && typeof (value as Record<string, unknown>).url !== 'string') fail('invalidFile', resource.resourceId)
      if (Object.hasOwn(entries, name) && !ownedKeys.includes(name) && JSON.stringify(entries[name]) !== JSON.stringify(value)) fail('resourceConflict', `${path}: ${name}`)
      entries[name] = value
    }
    document[field] = entries
    write(path, [...encoder.encode(JSON.stringify(document, null, 2) + '\n')], false, kind === 'plugin' ? [...new Set([...ownedKeys, ...selectedKeys])] : [...selectedKeys])
  }
  const skills = [] as ProjectPlan['skills']
  const selectedSkillRoots = new Set<string>()
  for (const resource of snapshot.resources.filter((resource) => resource.kind === 'skill' && !protectedKinds.includes('skill'))) {
    const root = `.claude/skills/${resource.resourceId.slice('skill/'.length)}`
    selectedSkillRoots.add(root)
    const target = current(root)
    const managed = previousSkillRoots.has(root)
    const lock = previous.find((output) => output.path === root)
    const conflict = target.hash !== null && (!managed || !lock || target.hash !== lock.hash)
    skills.push({ resourceId: resource.resourceId, path: root, replace: !conflict })
  }
  for (const root of previousSkillRoots) {
    if (selectedSkillRoots.has(root) || protectedKinds.includes('skill')) continue
    const target = current(root)
    const lock = previous.find((output) => output.path === root)
    skills.push({ resourceId: null, path: root, replace: target.hash === null || Boolean(lock && target.hash === lock.hash) })
  }
  for (const output of previous) if (!skillRoot(output.path) && !writes.has(output.path)) write(output.path, protectedKinds.includes('instruction') && output.path === projectInstructionPath ? current(output.path).bytes : null, output.executable, output.ownedKeys)
  return { snapshot, writes: [...writes.values()], skills, resources: snapshot.input.resources }
}
