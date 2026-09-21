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

export function createProjectPlan(snapshot: ProjectSnapshot): ProjectPlan {
  const writes = new Map<string, ProjectWrite>()
  const previous = snapshot.lock?.outputs ?? []
  const current = (path: string) => snapshot.files.find((file) => file.path === path) ?? fail('invalidFile', path)
  for (const output of previous) {
    const file = current(output.path)
    if (file.hash !== output.hash || file.executable !== output.executable) fail('fileChanged', output.path)
  }
  const write = (path: string, bytes: number[] | null, executable = false, ownedKeys: string[] = []) => {
    if (writes.has(path)) fail('resourceConflict', path)
    writes.set(path, { path, bytes, executable, ownedKeys })
  }
  const instructions = snapshot.resources.filter((r) => r.kind === 'instruction').sort((a, b) =>
    snapshot.input.resources.find((r) => r.resourceId === a.resourceId)!.order! - snapshot.input.resources.find((r) => r.resourceId === b.resourceId)!.order!)
  if (instructions.length) {
    const path = projectInstructionPath
    if (current(path).bytes !== null && !previous.some((o) => o.path === path)) fail('unmanagedFile', path)
    write(path, [...encoder.encode(instructions.map((r) => body(r.files[0].bytes!)).join('\n\n') + '\n')])
  }
  for (const resource of snapshot.resources.filter((r) => r.kind === 'skill')) {
    const prefix = `.claude/skills/${resource.resourceId.slice('skill/'.length)}/`
    // 不接管现有 Skill 包，避免同名资源混合。 / Do not take over existing Skill packages or mix unrelated files.
    for (const file of snapshot.files.filter((f) => f.path.startsWith(prefix) && f.bytes !== null)) {
      if (!previous.some((o) => o.path === file.path)) fail('unmanagedFile', file.path)
    }
    if (!resource.files.some((f) => f.path === 'SKILL.md')) fail('missingResource', resource.resourceId)
    for (const file of resource.files) {
      if (file.path !== 'resource-meta.json') write(prefix + file.path, file.bytes, file.executable)
    }
  }
  const nativeGroups = [
    { kind: 'plugin', path: '.claude/settings.json', field: 'enabledPlugins' },
    { kind: 'mcp', path: '.mcp.json', field: 'mcpServers' },
  ] as const
  for (const { kind, path, field } of nativeGroups) {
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
  for (const output of previous) if (!writes.has(output.path)) write(output.path, null)
  return { snapshot, writes: [...writes.values()] }
}
