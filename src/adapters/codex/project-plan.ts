import { parse } from 'smol-toml'
import type { ProjectConflict, ProjectConflictResolution, ProjectPlan, ProjectSnapshot, ProjectWrite } from '../../contracts/project-write'
import type { AppError } from '../../contracts/app-error'

export const projectInstructionPath = 'AGENTS.md'
const configPath = '.codex/config.toml'
const skillRootPath = '.codex/skills'
const appendOnlyInstructionKey = '__ageneat_append_only_instruction__'
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

function fail(reason: string, path: string): never { throw { code: 'preconditionFailed', params: { reason, path } } satisfies AppError }
function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('invalidFile', path)
  return value as Record<string, unknown>
}
function parseToml(bytes: number[] | null, path: string): Record<string, unknown> {
  if (!bytes) return {}
  try { return object(parse(decoder.decode(new Uint8Array(bytes))), path) }
  catch { return fail('invalidFile', path) }
}
function parseJson(bytes: number[] | null, path: string): Record<string, unknown> {
  try { return object(JSON.parse(decoder.decode(new Uint8Array(bytes ?? []))), path) }
  catch { return fail('invalidFile', path) }
}
function body(bytes: number[]): string {
  return decoder.decode(new Uint8Array(bytes)).replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
}
function same(left: unknown, right: unknown): boolean { return JSON.stringify(left) === JSON.stringify(right) }
function skillRoot(path: string): string | null {
  const parts = path.split('/')
  return parts.length >= 3 && parts[0] === '.codex' && parts[1] === 'skills' && parts[2] ? parts.slice(0, 3).join('/') : null
}
function skillRoots(snapshot: ProjectSnapshot): Set<string> {
  return new Set((snapshot.lock?.outputs ?? []).map((output) => skillRoot(output.path)).filter((path): path is string => Boolean(path)))
}
function metadata(snapshot: ProjectSnapshot, resourceId: string): Record<string, unknown> {
  const resource = snapshot.resources.find((item) => item.resourceId === resourceId) ?? fail('missingResource', resourceId)
  return parseJson(resource.files.find((file) => file.path === 'resource-meta.json')?.bytes ?? null, resourceId)
}
function name(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim() || ['__proto__', 'constructor', 'prototype'].includes(value)) fail('invalidFile', path)
  return value
}
function tableBlocks(content: string): { header: string | null, text: string }[] {
  const lines = content.match(/.*(?:\r?\n|$)/gu)?.filter((line) => line.length > 0) ?? []
  const blocks: { header: string | null, text: string }[] = []
  let header: string | null = null
  let text = ''
  const flush = () => { if (text) blocks.push({ header, text }); text = '' }
  for (const line of lines) {
    const next = line.trim()
    if (/^\[\[?[^\]]+\]\]?$/u.test(next)) { flush(); header = next }
    text += line
  }
  flush()
  return blocks
}
function removeTable(content: string, root: string, tableName: string): string {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const header = new RegExp(`^\\s*\\[${root.replace('.', '\\.')}(?:\\.${escaped}|\\.["']${escaped}["'])(?:\\.|\\])`, 'u')
  return tableBlocks(content).flatMap((block) => block.header && header.test(block.header) ? [] : [block.text]).join('')
}
function quoted(value: string): string { return JSON.stringify(value) }
function key(value: string): string { return /^[A-Za-z0-9_-]+$/u.test(value) ? value : quoted(value) }
function value(input: unknown, path: string): string {
  if (typeof input === 'string') return quoted(input)
  if (typeof input === 'boolean' || typeof input === 'number' && Number.isFinite(input)) return String(input)
  if (Array.isArray(input)) return `[${input.map((item) => value(item, path)).join(', ')}]`
  fail('invalidFile', path)
}
function appendMcp(content: string, serverName: string, definition: Record<string, unknown>, path: string): string {
  const root = `mcp_servers.${quoted(serverName)}`
  const blocks: string[] = []
  const render = (header: string, table: Record<string, unknown>) => {
    const scalar = Object.entries(table).filter(([, item]) => !item || typeof item !== 'object' || Array.isArray(item))
    const nested = Object.entries(table).filter(([, item]) => item && typeof item === 'object' && !Array.isArray(item)) as [string, Record<string, unknown>][]
    blocks.push(`[${header}]\n${scalar.map(([field, item]) => `${key(field)} = ${value(item, path)}\n`).join('')}`)
    for (const [field, item] of nested) render(`${header}.${key(field)}`, item)
  }
  render(root, definition)
  const prefix = content && !content.endsWith('\n') ? `${content}\n` : content
  return `${prefix}${prefix ? '\n' : ''}${blocks.join('\n')}\n`
}
function setPluginEnabled(content: string, identifier: string): string {
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const header = new RegExp(`^\\s*\\[plugins(?:\\.${escaped}|\\.["']${escaped}["'])\\]$`, 'u')
  let found = false
  const output = tableBlocks(content).map((block) => {
    if (!block.header || !header.test(block.header)) return block.text
    found = true
    const enabled = /^(\s*enabled\s*=\s*)(?:true|false)(\s*(?:#.*)?(?:\r?\n|$))/mu
    return enabled.test(block.text) ? block.text.replace(enabled, '$1true$2') : `${block.text}${block.text.endsWith('\n') ? '' : '\n'}enabled = true\n`
  }).join('')
  return found ? output : `${output}${output && !output.endsWith('\n') ? '\n' : ''}${output ? '\n' : ''}[plugins.${quoted(identifier)}]\nenabled = true\n`
}
function orderedInstructions(snapshot: ProjectSnapshot) {
  return snapshot.resources.filter((resource) => resource.kind === 'instruction').sort((left, right) => {
    const order = (id: string) => snapshot.input.resources.find((resource) => resource.resourceId === id)?.order ?? 0
    return order(left.resourceId) - order(right.resourceId)
  })
}
function appendInstruction(existing: string, addition: string): string {
  if (!existing) return addition
  return `${existing}${existing.endsWith('\n') ? '\n' : '\n\n'}${addition}`
}
function retainedAppendInstructions(snapshot: ProjectSnapshot): ProjectSnapshot['input']['resources'] {
  return snapshot.lock?.resources.filter((resource) => resource.resourceId.startsWith('instruction/')) ?? []
}
function mergeRetainedInstructions(snapshot: ProjectSnapshot): ProjectSnapshot['input']['resources'] {
  const selected = new Set(snapshot.input.resources.map((resource) => resource.resourceId))
  return [...snapshot.input.resources, ...retainedAppendInstructions(snapshot).filter((resource) => !selected.has(resource.resourceId))]
}

export function createProjectPlan(snapshot: ProjectSnapshot, decisions: Readonly<Record<string, ProjectConflictResolution>> = {}, scope: import('../../contracts/project-write').ConfigurationScope = 'project', protectedKinds: readonly string[] = []): ProjectPlan {
  // 用户级优先使用已有 override，包括空文件。 / User scope prefers an existing override, including an empty file.
  const instructionPath = scope === 'user' ? (snapshot.files.some(file => file.path === '.codex/AGENTS.override.md' && file.bytes !== null) ? '.codex/AGENTS.override.md' : '.codex/AGENTS.md') : projectInstructionPath;
  const writes = new Map<string, ProjectWrite>()
  const conflicts: ProjectConflict[] = []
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

  const instructions = protectedKinds.includes('instruction') ? [] : orderedInstructions(snapshot)
  let plannedResources = snapshot.input.resources
  const target = current(instructionPath)
  const instructionOutput = previous.find((output) => output.path === instructionPath)
  const appendOnly = instructionOutput?.ownedKeys.includes(appendOnlyInstructionKey) ?? false
  if (protectedKinds.includes('instruction')) {
    if (instructionOutput) write(instructionPath, target.bytes, instructionOutput.executable, instructionOutput.ownedKeys)
  } else if (appendOnly) {
    const prior = new Set(retainedAppendInstructions(snapshot).map((resource) => resource.resourceId))
    const additions = instructions.filter((resource) => !prior.has(resource.resourceId))
    if (!additions.length) {
      write(instructionPath, target.bytes, false, [appendOnlyInstructionKey])
      plannedResources = mergeRetainedInstructions(snapshot)
    }
    else {
      const id = `instruction:${instructionPath}`
      const content = `${additions.map((resource) => body(resource.files[0].bytes ?? [])).join('\n\n')}\n`
      const resolution = decisions[id]
      if (!resolution) conflicts.push({ id, kind: 'instruction', path: instructionPath, resolutions: ['replace', 'append'] })
      else if (resolution === 'replace') write(instructionPath, [...encoder.encode(`${instructions.map((resource) => body(resource.files[0].bytes ?? [])).join('\n\n')}\n`)])
      else if (resolution === 'append') {
        const existing = decoder.decode(new Uint8Array(target.bytes ?? []))
        write(instructionPath, [...encoder.encode(appendInstruction(existing, content))], false, [appendOnlyInstructionKey])
        plannedResources = mergeRetainedInstructions(snapshot)
      } else fail('invalidFile', instructionPath)
    }
  } else if (instructions.length) {
    const managed = Boolean(instructionOutput)
    const content = `${instructions.map((resource) => body(resource.files[0].bytes ?? [])).join('\n\n')}\n`
    const id = `instruction:${instructionPath}`
    if (target.bytes !== null && !managed) {
      const resolution = decisions[id]
      if (!resolution) conflicts.push({ id, kind: 'instruction', path: instructionPath, resolutions: ['replace', 'append'] })
      else if (resolution === 'replace') write(instructionPath, [...encoder.encode(content)])
      else if (resolution === 'append') {
        const existing = decoder.decode(new Uint8Array(target.bytes))
        write(instructionPath, [...encoder.encode(appendInstruction(existing, content))], false, [appendOnlyInstructionKey])
      } else fail('invalidFile', instructionPath)
    } else write(instructionPath, [...encoder.encode(content)])
  }

  const config = current(configPath)
  const configContent = config.bytes ? decoder.decode(new Uint8Array(config.bytes)) : ''
  const configValue = parseToml(config.bytes, configPath)
  const servers = configValue.mcp_servers === undefined ? {} : object(configValue.mcp_servers, configPath)
  const previousConfig = previous.find((output) => output.path === configPath)
  const ownedMcpNames = previousConfig?.ownedKeys ?? []
  const selectedMcps = snapshot.resources.filter((resource) => resource.kind === 'mcp' && !protectedKinds.includes('mcp')).map((resource) => {
    const meta = metadata(snapshot, resource.resourceId)
    const spec = object(meta.spec, resource.resourceId)
    const serverName = name(meta.name ?? resource.resourceId.slice('mcp/'.length), resource.resourceId)
    const connection = Object.fromEntries(Object.entries(object(spec.connection, resource.resourceId)).filter(([field]) => field !== 'type'))
    if (typeof connection.command !== 'string' && typeof connection.url !== 'string') fail('invalidFile', resource.resourceId)
    return { resourceId: resource.resourceId, name: serverName, connection }
  })
  const names = new Set<string>()
  for (const server of selectedMcps) {
    if (names.has(server.name)) fail('resourceConflict', server.name)
    names.add(server.name)
    if (Object.hasOwn(servers, server.name) && !ownedMcpNames.includes(server.name) && !same(servers[server.name], server.connection)) {
      const id = `mcp:${server.name}`
      if (decisions[id] !== 'replace') conflicts.push({ id, kind: 'mcp', path: `${configPath}: ${server.name}`, resourceId: server.resourceId, resolutions: ['replace'] })
    }
  }
  const selectedPlugins = snapshot.resources.filter((resource) => resource.kind === 'plugin' && !protectedKinds.includes('plugin')).map((resource) => {
    const spec = object(metadata(snapshot, resource.resourceId).spec, resource.resourceId)
    return name(spec.identifier, resource.resourceId)
  })
  if (!conflicts.some((conflict) => conflict.kind === 'mcp')) {
    let nextConfig = configContent
    for (const owned of protectedKinds.includes('mcp') ? [] : ownedMcpNames) nextConfig = removeTable(nextConfig, 'mcp_servers', owned)
    for (const server of selectedMcps) {
      nextConfig = removeTable(nextConfig, 'mcp_servers', server.name)
      nextConfig = appendMcp(nextConfig, server.name, server.connection, server.resourceId)
    }
    for (const identifier of selectedPlugins) nextConfig = setPluginEnabled(nextConfig, identifier)
    if (nextConfig !== configContent || previousConfig || scope === 'user' && selectedPlugins.length > 0) write(configPath, [...encoder.encode(nextConfig)], false, protectedKinds.includes('mcp') ? ownedMcpNames : selectedMcps.map((server) => server.name))
  }

  const skills: ProjectPlan['skills'] = []
  const selectedSkillRoots = new Set<string>()
  for (const resource of snapshot.resources.filter((resource) => resource.kind === 'skill' && !protectedKinds.includes('skill'))) {
    const root = `${skillRootPath}/${resource.resourceId.slice('skill/'.length)}`
    selectedSkillRoots.add(root)
    const target = current(root)
    const lock = previous.find((output) => output.path === root)
    const changed = target.hash !== null && (!previousSkillRoots.has(root) || !lock || target.hash !== lock.hash)
    const id = `skill:${root}`
    if (changed && decisions[id] !== 'replace') conflicts.push({ id, kind: 'skill', path: root, resourceId: resource.resourceId, resolutions: ['replace'] })
    skills.push({ resourceId: resource.resourceId, path: root, replace: !changed || decisions[id] === 'replace' })
  }
  for (const root of previousSkillRoots) {
    if (selectedSkillRoots.has(root) || protectedKinds.includes('skill')) continue
    const target = current(root)
    const lock = previous.find((output) => output.path === root)
    const changed = target.hash !== null && (!lock || target.hash !== lock.hash)
    const id = `skill:${root}`
    if (changed && decisions[id] !== 'replace') conflicts.push({ id, kind: 'skill', path: root, resolutions: ['replace'] })
    skills.push({ resourceId: null, path: root, replace: !changed || decisions[id] === 'replace' })
  }
  for (const output of previous) if (!skillRoot(output.path) && !writes.has(output.path)) {
    const inactiveInstruction = scope === 'user' && ['.codex/AGENTS.md', '.codex/AGENTS.override.md'].includes(output.path) && output.path !== instructionPath
    write(output.path, inactiveInstruction ? current(output.path).bytes : null, output.executable, inactiveInstruction ? output.ownedKeys : [])
  }
  return { snapshot, writes: [...writes.values()], skills, resources: plannedResources, conflicts }
}
