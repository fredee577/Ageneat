import { mcpConnection } from './mcp'
import { planPackages } from './package-plan'
import { planInstructionFiles } from '../../application/instruction-files'
import { instructionTypes } from './instruction-types'
import { piRules, skillEntryRoot } from '../agent-rules'
import { planExistingResources } from '../project-existing'
import { planUserPluginChanges } from '../user-plugin-plan'
import { planProjectPluginRemoval } from '../project-plugin-removal'
import { toggleProjectPlugin, removeProjectPlugins } from './project-plugin'
import { configurationConflicts, planInstruction, planSkills, sameContent, mcpEntryState, modifiedConfigurationResources } from '../configuration-conflicts'
import type { ProjectPlan, ProjectSnapshot, ProjectWrite } from '../../contracts/project-write'
import type { AppError } from '../../contracts/app-error'

export const projectInstructionPath = piRules.projectInstructionPath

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
  return skillEntryRoot(path, piRules.projectSkillRoot) ?? skillEntryRoot(path, piRules.skillRoot)
}
export function configurationResourcePaths(snapshot: ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope, resourceId: string): string[] {
  const kind = resourceId.split('/')[0]
  const mainPaths = (scope === 'user' ? piRules.instructionFiles : piRules.projectInstructionFiles).slice(0, 5)
  const main = mainPaths.find(path => snapshot.files.some(file => file.path === path && file.hash !== null)) ?? (scope === 'user' ? piRules.userInstructionPath : projectInstructionPath)
  return kind === 'instruction' ? [main] : kind === 'skill' ? [`${scope === 'user' ? piRules.skillRoot : piRules.projectSkillRoot}/${resourceId.slice(6)}`] : kind === 'plugin' ? [scope === 'user' ? piRules.pluginConfigPath : piRules.projectPluginConfigPath] : kind === 'mcp' ? [scope === 'user' ? piRules.userMcpPath : piRules.projectMcpPath] : []
}

export function configurationModifiedResources(snapshot: ProjectSnapshot, scope: import('../../contracts/project-write').ConfigurationScope): string[] {
  return modifiedConfigurationResources(snapshot, id => configurationResourcePaths(snapshot, scope, id), file => parse(file.bytes, file.path))
}

export function createProjectPlan(snapshot: ProjectSnapshot, decisions: Readonly<Record<string, import('../../contracts/project-write').ProjectConflictResolution>> = {}, scope: import('../../contracts/project-write').ConfigurationScope = 'project', protectedKinds: readonly string[] = []): ProjectPlan {
  const originalSnapshot = snapshot
  const instructionPath = configurationResourcePaths(snapshot, scope, 'instruction/main')[0]
  const pluginPath = scope === 'user' ? piRules.pluginConfigPath : piRules.projectPluginConfigPath
  const instructionPaths = new Set([instructionPath, ...(snapshot.input.instructionFiles?.map(file => file.path) ?? [])])
  snapshot = { ...snapshot, lock: snapshot.lock ? { ...snapshot.lock, resources: snapshot.lock.resources.filter(ref => !ref.resourceId.startsWith('instruction/')), outputs: snapshot.lock.outputs.filter(output => !instructionPaths.has(output.path)) } : null }
  const writes = new Map<string, ProjectWrite>()
  const previous = snapshot.lock?.outputs ?? []
  const current = (path: string) => snapshot.files.find((file) => file.path === path) ?? fail('invalidFile', path)
  const state = configurationConflicts(snapshot, decisions, resourceId => configurationResourcePaths(snapshot, scope, resourceId))
  const write = (path: string, bytes: number[] | null, ownedKeys: string[] = [], entries?: import('../../contracts/project-write').ConfigurationEntryBaseline[]) => {
    if (writes.has(path)) fail('resourceConflict', path)
    writes.set(path, { path, bytes, ownedKeys, ...(entries?.length ? { entries } : {}) })
  }
  if (!protectedKinds.includes('instruction')) { if (snapshot.input.instructionFiles) planInstructionFiles(snapshot, instructionTypes, scope, write); else planInstruction(snapshot, instructionPath, state, write) }
  const nativeGroups = [
    { kind: 'mcp', path: scope === 'user' ? piRules.userMcpPath : piRules.projectMcpPath, field: 'mcpServers' },
  ] as const
  const mcpStates: ReturnType<typeof mcpEntryState>[] = []
  for (const { kind, path, field } of nativeGroups) {
    if (state.blocked(path)) continue
    if (protectedKinds.includes(kind)) {
      const owned = previous.find(output => output.path === path)
      if (owned) write(path, current(path).bytes, owned.ownedKeys, owned.entries)
      continue
    }
    const selected = snapshot.resources.filter((r) => r.kind === kind)
    const ownedKeys = previous.find((o) => o.path === path)?.ownedKeys ?? []
    if (!selected.length && !previous.some((o) => o.path === path)) continue
    const document = parse(current(path).bytes, path)
    const entries = document[field] === undefined ? {} : object(document[field], path)
    const mcp = mcpEntryState(snapshot, path, field, entries)
    mcpStates.push(mcp)
    for (const owned of ownedKeys) {
      if (mcp.kept.has(owned)) continue
      key(owned, path)
      delete entries[owned]
    }
    const selectedKeys = new Set<string>(mcp.kept)
    const seenKeys = new Set<string>()
    for (const resource of selected) {
      const meta = parse(resource.files.find((f) => f.path === 'resource-meta.json')?.bytes ?? null, resource.resourceId)
      const spec = object(meta.spec, resource.resourceId)
      const name = key(meta.name ?? resource.resourceId.slice('mcp/'.length), resource.resourceId)
      if (seenKeys.has(name)) fail('resourceConflict', name)
      seenKeys.add(name)
      selectedKeys.add(name)
      if (mcp.kept.has(name)) continue
      const value = mcpConnection(spec.connection, name)
      if (typeof (value as Record<string, unknown>).command !== 'string' && typeof (value as Record<string, unknown>).url !== 'string') fail('invalidFile', resource.resourceId)
      if (!snapshot.input.existingResources?.some(d => d.kind === 'mcp' && d.name === name && d.action === 'library') && Object.hasOwn(entries, name) && !ownedKeys.includes(name) && !sameContent(entries[name], value)) {
        const resolution = state.decide({ id: `${kind}:${name}`, kind, path: `${path}: ${name}`, resourceId: resource.resourceId })
        if (resolution === 'keep') { mcp.record(resource.resourceId, name, value); continue }
        if (!resolution) { selectedKeys.delete(name); state.exclude(resource.resourceId); continue }
      }
      mcp.record(resource.resourceId, name, value)
      entries[name] = value
    }
    if (!selectedKeys.size && !ownedKeys.length && !previous.some(output => output.path === path)) continue
    document[field] = entries
    write(path, sameContent(parse(current(path).bytes, path), document) ? current(path).bytes : [...encoder.encode(JSON.stringify(document, null, 2) + '\n')], [...selectedKeys], mcp.entries)
  }
  planPackages(snapshot, scope, pluginPath, writes, protectedKinds)
  const skills = planSkills(snapshot, scope === 'user' ? piRules.skillRoot : piRules.projectSkillRoot, state, protectedKinds.includes('skill'))
  for (const output of previous) if (!skillRoot(output.path) && output.path !== pluginPath && !writes.has(output.path) && !state.blocked(output.path) && !state.conflicts.some(conflict => conflict.path === output.path)) write(output.path, protectedKinds.includes('instruction') && output.path === projectInstructionPath ? current(output.path).bytes : null, output.ownedKeys)
  for (const write of writes.values()) if (nativeGroups.some(group => group.path === write.path)) write.trackHash = false
  const plan = state.finish([...writes.values()], skills)
  mcpStates.forEach(mcp => mcp.preserveReferences(plan.resources))
  plan.snapshot = originalSnapshot
  plan.resources = plan.resources.filter(ref => !ref.resourceId.startsWith('instruction/'))
  planExistingResources(plan, scope === 'user' ? piRules.userMcpPath : piRules.projectMcpPath, 'mcpServers', file => parse(file.bytes, file.path), value => [...encoder.encode(JSON.stringify(value, null, 2) + '\n')])
  return scope === 'user' ? planUserPluginChanges(plan, pluginPath, (file, id, enabled) => toggleProjectPlugin(file, id, enabled, { home: snapshot.input.path })) : planProjectPluginRemoval(plan, pluginPath, removeProjectPlugins)
}
