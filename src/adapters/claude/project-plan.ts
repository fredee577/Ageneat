import { planInstructionFiles } from '../../application/instruction-files'
import { instructionTypes } from './instruction-types'
import { claudeRules, skillEntryRoot } from '../agent-rules'
import { planExistingResources } from '../project-existing'
import { planUserPluginChanges } from '../user-plugin-plan'
import { planProjectPluginRemoval } from '../project-plugin-removal'
import { toggleProjectPlugin, removeProjectPlugins } from './project-plugin'
import { configurationConflicts, planInstruction, planSkills, sameContent, mcpEntryState, modifiedConfigurationResources } from '../configuration-conflicts'
import type { ProjectPlan, ProjectSnapshot, ProjectWrite } from '../../contracts/project-write'
import type { AppError } from '../../contracts/app-error'

export const projectInstructionPath = claudeRules.projectInstructionPath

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
function skillRoot(path: string): string | null {
  return skillEntryRoot(path, claudeRules.projectSkillRoot)
}
export function configurationResourcePaths(_snapshot: ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope, resourceId: string): string[] {
  const kind = resourceId.split('/')[0]
  return kind === 'instruction' ? [projectInstructionPath] : kind === 'skill' ? [`${claudeRules.projectSkillRoot}/${resourceId.slice(6)}`] : kind === 'plugin' ? [claudeRules.pluginConfigPath] : kind === 'mcp' ? [scope === 'user' ? claudeRules.userMcpPath : claudeRules.projectMcpPath] : []
}

export function configurationModifiedResources(snapshot: ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope): string[] {
  return modifiedConfigurationResources(snapshot, id => configurationResourcePaths(snapshot, scope, id), file => parse(file.bytes, file.path))
}

export function createProjectPlan(snapshot: ProjectSnapshot, decisions: Readonly<Record<string, import('../../contracts/project-write').ProjectConflictResolution>> = {}, scope: import('../../contracts/project-write').ConfigurationScope = 'project', protectedKinds: readonly string[] = []): ProjectPlan {
  const originalSnapshot = snapshot
  const instructionPaths = new Set([projectInstructionPath, ...(snapshot.input.instructionFiles?.map(file => file.path) ?? [])])
  snapshot = { ...snapshot, lock: snapshot.lock ? { ...snapshot.lock, resources: snapshot.lock.resources.filter(ref => !ref.resourceId.startsWith('instruction/')), outputs: snapshot.lock.outputs.filter(output => !instructionPaths.has(output.path)) } : null }
  const writes = new Map<string, ProjectWrite>()
  const previous = snapshot.lock?.outputs ?? []
  const current = (path: string) => snapshot.files.find((file) => file.path === path) ?? fail('invalidFile', path)
  const state = configurationConflicts(snapshot, decisions, resourceId => configurationResourcePaths(snapshot, scope, resourceId))
  const write = (path: string, bytes: number[] | null, ownedKeys: string[] = [], entries?: import('../../contracts/project-write').ConfigurationEntryBaseline[]) => {
    if (writes.has(path)) fail('resourceConflict', path)
    writes.set(path, { path, bytes, ownedKeys, ...(entries?.length ? { entries } : {}) })
  }
  if (!protectedKinds.includes('instruction')) { if (snapshot.input.instructionFiles) planInstructionFiles(snapshot, instructionTypes, scope, write); else planInstruction(snapshot, projectInstructionPath, state, write) }
  const nativeGroups = [
    { kind: 'plugin', path: claudeRules.pluginConfigPath, field: 'enabledPlugins' },
    { kind: 'mcp', path: scope === 'user' ? claudeRules.userMcpPath : claudeRules.projectMcpPath, field: 'mcpServers' },
  ] as const
  const mcpStates: ReturnType<typeof mcpEntryState>[] = []
  for (const { kind, path, field } of nativeGroups) {
    if (state.blocked(path)) continue
    if (kind === 'plugin' && scope === 'user') {
      if (previous.some(output => output.path === path)) write(path, current(path).bytes)
      continue
    }
    if (protectedKinds.includes(kind)) {
      const owned = previous.find(output => output.path === path)
      if (owned) write(path, current(path).bytes, owned.ownedKeys, owned.entries)
      continue
    }
    const retainedPlugins = kind === 'plugin' && scope === 'project' ? snapshot.input.pluginRemoval?.retainedIdentifiers ?? [] : []
    const selected = snapshot.resources.filter((r) => r.kind === kind)
    const ownedKeys = previous.find((o) => o.path === path)?.ownedKeys ?? []
    if (!selected.length && !retainedPlugins.length && !previous.some((o) => o.path === path)) continue
    const document = parse(current(path).bytes, path)
    const entries = document[field] === undefined ? {} : object(document[field], path)
    const priorEntries = { ...entries }
    const mcp = kind === 'mcp' ? mcpEntryState(snapshot, path, field, entries) : null
    if (mcp) mcpStates.push(mcp)
    for (const owned of ownedKeys) {
      if (mcp?.kept.has(owned) || kind === 'plugin' && snapshot.input.pluginRemoval && [...retainedPlugins, ...snapshot.input.pluginRemoval.identifiers].includes(owned)) continue
      key(owned, path)
      if (kind === 'plugin' && scope === 'user') entries[owned] = false
      else delete entries[owned]
    }
    const selectedKeys = new Set<string>(mcp?.kept ?? retainedPlugins)
    const seenKeys = new Set<string>()
    for (const resource of selected) {
      const meta = parse(resource.files.find((f) => f.path === 'resource-meta.json')?.bytes ?? null, resource.resourceId)
      const spec = object(meta.spec, resource.resourceId)
      const name = key(kind === 'plugin' ? spec.identifier : meta.name ?? resource.resourceId.slice('mcp/'.length), resource.resourceId)
      if (seenKeys.has(name)) fail('resourceConflict', name)
      seenKeys.add(name)
      selectedKeys.add(name)
      if (mcp?.kept.has(name)) continue
      const value = kind === 'plugin' ? (retainedPlugins.includes(name) || scope === 'project' && typeof priorEntries[name] === 'boolean' ? priorEntries[name] : true) : object(spec.connection, resource.resourceId)
      if (kind === 'mcp' && typeof (value as Record<string, unknown>).command !== 'string' && typeof (value as Record<string, unknown>).url !== 'string') fail('invalidFile', resource.resourceId)
      // Plugin 按完整标识直接应用启用状态，只有 MCP 进入内容冲突处理。 / Apply plugin state by full identifier; only MCP needs content conflict resolution.
      if (kind === 'mcp' && !snapshot.input.existingResources?.some(d => d.kind === 'mcp' && d.name === name && d.action === 'library') && Object.hasOwn(entries, name) && !ownedKeys.includes(name) && !sameContent(entries[name], value)) {
        const resolution = state.decide({ id: `${kind}:${name}`, kind, path: `${path}: ${name}`, resourceId: resource.resourceId })
        if (resolution === 'keep' && mcp) { mcp.record(resource.resourceId, name, value); continue }
        if (!resolution || resolution === 'keep') { selectedKeys.delete(name); state.exclude(resource.resourceId); continue }
      }
      mcp?.record(resource.resourceId, name, value)
      entries[name] = value
    }
    if (!selectedKeys.size && !ownedKeys.length && !previous.some(output => output.path === path)) continue
    document[field] = entries
    write(path, sameContent(parse(current(path).bytes, path), document) ? current(path).bytes : [...encoder.encode(JSON.stringify(document, null, 2) + '\n')], kind === 'plugin' && scope === 'user' ? [...new Set([...ownedKeys, ...selectedKeys])] : [...selectedKeys], mcp?.entries)
  }
  const skills = planSkills(snapshot, claudeRules.projectSkillRoot, state, protectedKinds.includes('skill'))
  for (const output of previous) if (!skillRoot(output.path) && !writes.has(output.path) && !state.blocked(output.path) && !state.conflicts.some(conflict => conflict.path === output.path)) write(output.path, protectedKinds.includes('instruction') && output.path === projectInstructionPath ? current(output.path).bytes : null, output.ownedKeys)
  for (const write of writes.values()) if (nativeGroups.some(group => group.path === write.path)) write.trackHash = false
  const plan = state.finish([...writes.values()], skills)
  mcpStates.forEach(mcp => mcp.preserveReferences(plan.resources))
  plan.snapshot = originalSnapshot
  plan.resources = plan.resources.filter(ref => !ref.resourceId.startsWith('instruction/'))
  planExistingResources(plan, scope === 'user' ? claudeRules.userMcpPath : claudeRules.projectMcpPath, 'mcpServers', file => parse(file.bytes, file.path), value => [...encoder.encode(JSON.stringify(value, null, 2) + '\n')])
  return scope === 'user' ? planUserPluginChanges(plan, claudeRules.pluginConfigPath, toggleProjectPlugin) : planProjectPluginRemoval(plan, claudeRules.pluginConfigPath, removeProjectPlugins)
}
