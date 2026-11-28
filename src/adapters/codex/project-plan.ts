import { planInstructionFiles } from '../../application/instruction-files'
import { instructionTypes } from './instruction-types'
import { codexRules, skillEntryRoot } from '../agent-rules'
import { planExistingResources } from '../project-existing'
import { planUserPluginChanges } from '../user-plugin-plan'
import { planProjectPluginRemoval } from '../project-plugin-removal'
import { toggleProjectPlugin, removeProjectPlugins } from './project-plugin'
import { configurationConflicts, planInstruction, planSkills, sameContent, mcpEntryState, modifiedConfigurationResources } from '../configuration-conflicts'
import { parse, stringify } from 'smol-toml'
import type { ProjectConflictResolution, ProjectPlan, ProjectSnapshot, ProjectWrite } from '../../contracts/project-write'
import type { AppError } from '../../contracts/app-error'

export const projectInstructionPath = codexRules.projectInstructionPath
const configPath = codexRules.pluginConfigPath
const skillRootPath = codexRules.projectSkillRoot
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
function skillRoot(path: string): string | null {
  return skillEntryRoot(path, codexRules.projectSkillRoot)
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
export function removeTable(content: string, root: string, tableName: string): string {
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
export function setPluginEnabled(content: string, identifier: string, state = true): string {
  const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const header = new RegExp(`^\\s*\\[plugins(?:\\.${escaped}|\\.["']${escaped}["'])\\]$`, 'u')
  let found = false
  const output = tableBlocks(content).map((block) => {
    if (!block.header || !header.test(block.header)) return block.text
    found = true
    const enabled = /^(\s*enabled\s*=\s*)(?:true|false)(\s*(?:#.*)?(?:\r?\n|$))/mu
    return enabled.test(block.text) ? block.text.replace(enabled, `$1${state}$2`) : `${block.text}${block.text.endsWith('\n') ? '' : '\n'}enabled = ${state}\n`
  }).join('')
  const result = found ? output : `${output}${output && !output.endsWith('\n') ? '\n' : ''}${output ? '\n' : ''}[plugins.${quoted(identifier)}]\nenabled = ${state}\n`
  const expected = parse(content)
  const plugins = (expected.plugins ??= {}) as Record<string, Record<string, unknown>>
  plugins[identifier] = { ...plugins[identifier], enabled: state }
  try { if (sameContent(parse(result), expected)) return result } catch { /* 非标准表布局回退序列化。 / Serialize uncommon table layouts. */ }
  return stringify(expected)
}
export function configurationResourcePaths(snapshot: ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope, resourceId: string): string[] {
  const instructionPath = scope === 'user' ? (snapshot.files.some(file => file.path === codexRules.userInstructionOverridePath && file.hash !== null) ? codexRules.userInstructionOverridePath : codexRules.userInstructionPath) : projectInstructionPath
  const kind = resourceId.split('/')[0]
  return kind === 'instruction' ? [instructionPath] : kind === 'skill' ? [`${skillRootPath}/${resourceId.slice(6)}`] : ['mcp', 'plugin'].includes(kind) ? [configPath] : []
}

export function configurationModifiedResources(snapshot: ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope): string[] {
  return modifiedConfigurationResources(snapshot, id => configurationResourcePaths(snapshot, scope, id), file => parseToml(file.bytes, file.path))
}

export function createProjectPlan(snapshot: ProjectSnapshot, decisions: Readonly<Record<string, ProjectConflictResolution>> = {}, scope: import('../../contracts/project-write').ConfigurationScope = 'project', protectedKinds: readonly string[] = []): ProjectPlan {
  // 用户级优先使用已有 override，包括空文件。 / User scope prefers an existing override, including an empty file.
  const instructionPath = scope === 'user' ? (snapshot.files.some(file => file.path === codexRules.userInstructionOverridePath && file.hash !== null) ? codexRules.userInstructionOverridePath : codexRules.userInstructionPath) : projectInstructionPath
  const originalSnapshot = snapshot
  const instructionPaths = new Set([...(scope === 'user' ? [codexRules.userInstructionPath, codexRules.userInstructionOverridePath] : []), instructionPath, ...(snapshot.input.instructionFiles?.map(file => file.path) ?? [])])
  snapshot = { ...snapshot, lock: snapshot.lock ? { ...snapshot.lock, resources: snapshot.lock.resources.filter(ref => !ref.resourceId.startsWith('instruction/')), outputs: snapshot.lock.outputs.filter(output => !instructionPaths.has(output.path)) } : null }
  const writes = new Map<string, ProjectWrite>()
  const previous = snapshot.lock?.outputs ?? []
  const current = (path: string) => snapshot.files.find((file) => file.path === path) ?? fail('invalidFile', path)
  const state = configurationConflicts(snapshot, decisions, resourceId => configurationResourcePaths(snapshot, scope, resourceId))
  const write = (path: string, bytes: number[] | null, ownedKeys: string[] = [], entries?: import('../../contracts/project-write').ConfigurationEntryBaseline[]) => {
    if (writes.has(path)) fail('resourceConflict', path)
    writes.set(path, { path, bytes, ownedKeys, ...(entries?.length ? { entries } : {}) })
  }

  if (protectedKinds.includes('instruction')) {
    const output = previous.find(output => output.path === instructionPath)
    if (output && !state.blocked(instructionPath)) write(instructionPath, current(instructionPath).bytes, output.ownedKeys)
  } else { if (snapshot.input.instructionFiles) planInstructionFiles(snapshot, instructionTypes, scope, write); else planInstruction(snapshot, instructionPath, state, write) }

  let mcp: ReturnType<typeof mcpEntryState> | undefined
  if (!state.blocked(configPath)) {
    const config = current(configPath)
    const configContent = config.bytes ? decoder.decode(new Uint8Array(config.bytes)) : ''
    const configValue = parseToml(config.bytes, configPath)
    const servers = configValue.mcp_servers === undefined ? {} : object(configValue.mcp_servers, configPath)
    mcp = mcpEntryState(snapshot, configPath, 'mcp_servers', servers)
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
    const names = new Set<string>(mcp.kept)
    const keepNames = new Set<string>(mcp.kept)
    const seenNames = new Set<string>()
    for (const server of selectedMcps) {
      if (seenNames.has(server.name)) fail('resourceConflict', server.name)
      seenNames.add(server.name)
      names.add(server.name)
      if (mcp.kept.has(server.name)) continue
      mcp.record(server.resourceId, server.name, server.connection)
      if (!snapshot.input.existingResources?.some(d => d.kind === 'mcp' && d.name === server.name && d.action === 'library') && Object.hasOwn(servers, server.name) && !ownedMcpNames.includes(server.name) && !sameContent(servers[server.name], server.connection)) {
        const id = `mcp:${server.name}`
        const resolution = state.decide({ id, kind: 'mcp', path: `${configPath}: ${server.name}`, resourceId: server.resourceId })
        if (resolution === 'keep') keepNames.add(server.name)
      }
    }
    const plugins = configValue.plugins === undefined ? {} : object(configValue.plugins, configPath)
    const retainedPlugins = scope === 'project' ? snapshot.input.pluginRemoval?.retainedIdentifiers ?? [] : []
    const selectedPlugins = snapshot.resources.filter((resource) => scope !== 'user' && resource.kind === 'plugin' && !protectedKinds.includes('plugin')).map((resource) => {
      const spec = object(metadata(snapshot, resource.resourceId).spec, resource.resourceId)
      const identifier = name(spec.identifier, resource.resourceId)
      // 同标识 Plugin 直接更新启用字段，保留原表其他属性。 / Update matching plugin enablement without replacing other table fields.
      if (Object.hasOwn(plugins, identifier)) object(plugins[identifier], configPath)
      return identifier
    })
    if (!state.conflicts.some((conflict) => ['mcp', 'plugin'].includes(conflict.kind))) {
      let nextConfig = configContent
      for (const owned of protectedKinds.includes('mcp') ? [] : ownedMcpNames.filter(name => !names.has(name))) nextConfig = removeTable(nextConfig, 'mcp_servers', owned)
      for (const server of selectedMcps.filter(server => names.has(server.name) && !keepNames.has(server.name))) {
        if (sameContent(servers[server.name], server.connection)) continue
        nextConfig = removeTable(nextConfig, 'mcp_servers', server.name)
        nextConfig = appendMcp(nextConfig, server.name, server.connection, server.resourceId)
      }
      const ownedPlugins = previousConfig?.pluginKeys ?? []
      if (scope === 'project' && !protectedKinds.includes('plugin')) {
        for (const identifier of ownedPlugins.filter(id => !selectedPlugins.includes(id) && !retainedPlugins.includes(id) && !snapshot.input.pluginRemoval?.identifiers.includes(id))) {
          const expected = parse(nextConfig)
          const tables = expected.plugins as Record<string, unknown> | undefined
          if (tables) delete tables[identifier]
          const removed = removeTable(nextConfig, 'plugins', identifier)
          try { nextConfig = sameContent(parse(removed), expected) ? removed : stringify(expected) }
          catch { nextConfig = stringify(expected) }
        }
      }
      for (const identifier of selectedPlugins) if (identifier && !retainedPlugins.includes(identifier)) {
        const existing = plugins[identifier] as Record<string, unknown> | undefined
        nextConfig = setPluginEnabled(nextConfig, identifier, scope === 'project' && typeof existing?.enabled === 'boolean' ? existing.enabled : true)
      }
      if (nextConfig !== configContent || previousConfig || names.size > 0 || selectedPlugins.some(Boolean) || retainedPlugins.length) write(configPath, [...encoder.encode(nextConfig)], protectedKinds.includes('mcp') ? ownedMcpNames : [...names], protectedKinds.includes('mcp') ? previousConfig?.entries : mcp.entries)
    }
  }
  const skills = planSkills(snapshot, skillRootPath, state, protectedKinds.includes('skill'))
  for (const output of previous) if (!skillRoot(output.path) && !writes.has(output.path) && !state.blocked(output.path) && !state.conflicts.some(conflict => conflict.path === output.path)) {
    const inactiveInstruction = scope === 'user' && [codexRules.userInstructionPath, codexRules.userInstructionOverridePath].includes(output.path) && output.path !== instructionPath
    write(output.path, inactiveInstruction ? current(output.path).bytes : null, inactiveInstruction ? output.ownedKeys : [])
  }
  const configWrite = writes.get(configPath)
  if (configWrite) {
    configWrite.trackHash = false
    if (scope === 'project') configWrite.pluginKeys = protectedKinds.includes('plugin') ? previous.find(output => output.path === configPath)?.pluginKeys : [...new Set([...snapshot.resources.filter(resource => resource.kind === 'plugin').map(resource => name(object(metadata(snapshot, resource.resourceId).spec, resource.resourceId).identifier, resource.resourceId)), ...(snapshot.input.pluginRemoval?.retainedIdentifiers ?? [])])]
  }
  const plan = state.finish([...writes.values()], skills)
  mcp?.preserveReferences(plan.resources)
  plan.snapshot = originalSnapshot
  plan.resources = plan.resources.filter(ref => !ref.resourceId.startsWith('instruction/'))
  planExistingResources(plan, codexRules.pluginConfigPath, 'mcp_servers', file => parseToml(file.bytes, file.path), (value, original, name) => { const patched = removeTable(decoder.decode(new Uint8Array(original.bytes ?? [])), 'mcp_servers', name); try { if (sameContent(parse(patched), value)) return [...encoder.encode(patched)] } catch { /* 非标准布局回退序列化。 / Serialize nonstandard layouts. */ } return [...encoder.encode(stringify(value as Parameters<typeof stringify>[0]))] })
  return scope === 'user' ? planUserPluginChanges(plan, codexRules.pluginConfigPath, toggleProjectPlugin) : planProjectPluginRemoval(plan, codexRules.pluginConfigPath, removeProjectPlugins)
}
