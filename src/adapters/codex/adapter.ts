import { apiConfiguration } from './api-config'
import { instructionTypes } from './instruction-types'
import { presetSupportsAgent } from '../../domain/preset-scope'
import { projectClearWrites } from '../project-clear'
import { skillDescription } from '../skill-metadata'
import { codexRules, pathSuffixPattern, escapePathPattern } from '../agent-rules'
import { discoverProjectImports } from '../project-auto-import'
import { parse as parseExistingToml } from 'smol-toml'
import { existingProjectResources } from '../project-existing'
import { pluginManifestPaths, readPluginManifest } from './plugin-manifest'
import { validatePluginAvailability } from './plugin-validation'
import { projectPlugins, toggleProjectPlugin, managedProjectPluginIdentifiers } from './project-plugin'
import { discovery, parseDiscoveryVersion } from './discovery'
import { parse, stringify } from 'smol-toml'
import { projectHistoryRequest, projectListFilters, interpretProjectHistory } from './project-discovery'
import { parseSession, sessionResumeCommand, sessionActions } from './project-session'
import type { AgentAdapter } from '../../application/ports/agent-adapter'
import type { NativeScanRequest, NativeScanResult, NativeScannedFile } from '../../contracts/native-scan'
import type { ScanReport, ScanResource, ScanResourceKind, ScanSkill } from '../../contracts/scan-result'
import type { AgentBackupPlan, BackupPlanEntry } from '../../contracts/backup'
import type { InstructionOrganizeSource, NativeInstructionOrganizeRequest, NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult } from '../../contracts/instruction-organize'
import type { NativeOrganizeSkillsRequest, NativePrepareSkillOrganizeResult, SkillConflictDecision, SkillSourceMode } from '../../contracts/skill-organize'
import type { NativeFileWrite, SourceReference, SourceSnapshot } from '../../contracts/source-snapshot'
import type { NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult, NativeResourceOrganizeRequest, ResourceConflictDecision, ResourcePreparationIntent } from '../../contracts/resource-organize'
import type { NewInstructionTarget } from '../../contracts/new-instruction'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { configurationModifiedResources, configurationResourcePaths, createProjectPlan, projectInstructionPath } from './project-plan'

const skillFilePattern = pathSuffixPattern(codexRules.skillRoot, '/[^/.][^/]*/SKILL\\.md')
const skillLinkPattern = pathSuffixPattern(codexRules.skillRoot, '/[^/.][^/]*')
const skillPathPattern = pathSuffixPattern(codexRules.skillRoot, '/([^/]+)')
const pluginPathPattern = pathSuffixPattern(codexRules.pluginRoots[0], '/([^/]+/[^/]+/[^/]+)')
const pluginMcpFilePattern = pathSuffixPattern(codexRules.pluginRoots[0], `/[^/]+/[^/]+/[^/]+/(?:${['.mcp.json', ...pluginManifestPaths].map(escapePathPattern).join('|')})`)

const configPath = codexRules.pluginConfigPath
const encoder = new TextEncoder()

export class CodexAdapter implements AgentAdapter {
  pluginLibraryResourceId(_name: string, identifier: string) { return `plugin/codex/${slug(identifier)}` }
  readonly apiConfiguration = apiConfiguration
  createProjectClearWrites(check: import('../../contracts/project-write').ProjectClearCheck) { return projectClearWrites(check, codexRules, parse, value => stringify(value as Parameters<typeof stringify>[0])) }
  readonly pluginConfigurationPath = codexRules.pluginConfigPath
  readonly discovery = discovery
  readonly parseDiscoveryVersion = parseDiscoveryVersion
  readonly latestVersionSource = { kind: 'npmDistTag', packageName: '@openai/codex', tag: 'latest' } as const

  readonly projectInstructionPath = projectInstructionPath
  readonly userInstructionPath = codexRules.userInstructionPath
  readonly instructionTypes = instructionTypes
  configurationResourcePaths = configurationResourcePaths
  configurationModifiedResources = configurationModifiedResources
  validatePluginAvailability = validatePluginAvailability
  editMcp(text: string, name: string, value: Record<string, unknown>) { const document = parseExistingToml(text); (document.mcp_servers as Record<string, unknown>)[name] = value; return stringify(document) }
  previewMcp(text: string, name: string) { return (parseExistingToml(text).mcp_servers as Record<string, unknown> | undefined)?.[name] }
  readonly userImportPaths = { skillRoot: codexRules.skillRoot, mcpPaths: [codexRules.userMcpPath] }
  readonly projectImportPaths = { skillRoot: codexRules.projectSkillRoot, mcpPaths: [codexRules.projectMcpPath] }
  discoverProjectImports(scan: import('../../contracts/project-auto-import').AutoImportScan) { return discoverProjectImports(scan, 'mcp_servers', file => parseExistingToml(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? [])))) }
  existingProjectResources(inspection: import('../../contracts/project-existing').ProjectResourceInspection, scope: import('../../contracts/project-write').ConfigurationScope = 'project') { return existingProjectResources(inspection, scope === 'user' ? [codexRules.skillRoot] : [codexRules.projectSkillRoot, ...codexRules.projectCompatibleSkillRoots], codexRules.pluginConfigPath, 'mcp_servers', file => parseExistingToml(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? [])))) }
  managedProjectPluginIdentifiers = managedProjectPluginIdentifiers
  projectPlugins = projectPlugins
  toggleProjectPlugin = toggleProjectPlugin
  createProjectPlan = createProjectPlan
  readonly projectHistoryRequest = projectHistoryRequest
  readonly projectListFilters = projectListFilters
  interpretProjectHistory = interpretProjectHistory
  sessionActions = sessionActions
  parseSession = parseSession
  sessionResumeCommand = sessionResumeCommand
  readonly agentId = 'codex' as const
  readonly mergeSkillSettingsIntoResourceWrite = true
  readonly supportStatus = 'supported' as const

  supportsLibraryResource(resource: import('../../contracts/library').LibraryResource): boolean {
    if (resource.kind === 'preset') return Boolean(resource.preset && presetSupportsAgent(resource.preset, this.agentId))
    return resource.kind !== 'plugin' || resource.id.startsWith('plugin/codex/')
  }

  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest {
    const paths: Record<ScanResourceKind, string[]> = {
      instruction: [codexRules.userInstructionOverridePath, codexRules.userInstructionPath],
      skill: [codexRules.skillRoot],
      mcp: [configPath],
      plugin: [configPath],
    }
    return { agentId: this.agentId, relativePaths: paths[kind] }
  }

  createFollowUpUserScanRequest(kind: ScanResourceKind, result: NativeScanResult): NativeScanRequest | null {
    if (kind !== 'plugin' && kind !== 'mcp') return null
    const config = readConfig(result.files)
    const relativePaths = Object.keys(object(config?.value.plugins) ?? {}).flatMap((identifier) => {
      const identity = pluginIdentity(identifier)
      return identity ? [`${codexRules.pluginRoots[0]}/${identity.marketplace}/${identity.name}`] : []
    })
    return relativePaths.length ? { agentId: this.agentId, relativePaths } : null
  }

  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport {
    let resources: ScanResource[] = []
    if (kind === 'instruction') {
      resources = result.files.filter((file) => codexRules.instructionFiles.some(path => normalize(file.sourcePath).endsWith(`/${path}`))).map((file) => ({
        kind: 'instruction', id: `instruction:${normalize(file.sourcePath)}`, name: basename(file.sourcePath), type: 'main',
        importOrigin: null, fullLoadBytes: file.sizeBytes, fullLoadTokens: tokens(file.content), sourcePath: file.sourcePath, resolvedPath: file.resolvedPath,
      }))
    } else if (kind === 'skill') resources = readSkills(result)
    else {
      const config = readConfig(result.files)
      if (config && kind === 'mcp') {
        const pluginMcps = pluginMcpNames(result.files)
        resources = Object.entries(object(config.value.mcp_servers) ?? {}).flatMap(([name, value]) => {
          const record = object(value)
          return record ? [{
            kind: 'mcp', id: `mcp:${name}`, name, description: string(record.description),
            transport: typeof record.command === 'string' ? 'stdio' : typeof record.url === 'string' ? 'streamableHttp' : 'unknown',
            origin: pluginMcps.has(name) ? 'pluginDerived' as const : isHostManagedMcp(name, record) ? 'hostManaged' as const : 'user' as const,
            sourcePath: config.file.sourcePath, resolvedPath: config.file.resolvedPath,
          }] : []
        })
      } else if (config && kind === 'plugin') {
        const configRoot = dirname(normalize(config.file.sourcePath))
        const home = dirname(configRoot)
        const validation = validatePluginAvailability({ scope: 'user', configRoot, scan: result, inspectedPaths: [normalize(config.file.sourcePath), ...(this.createFollowUpUserScanRequest('plugin', result)?.relativePaths ?? []).map(path => `${home}/${path}`)] })
        resources = Object.entries(object(config.value.plugins) ?? {}).flatMap(([identifier, value]) => {
          const identity = pluginIdentity(identifier)
          const setting = object(value)
          if (!identity || typeof setting?.enabled !== 'boolean') return []
          const checked = validation.plugins.find(plugin => plugin.identifier === identifier)
          const root = checked?.installationCheck.path
          if (!checked?.passed || !root) return []
          // 使用验证确认的实体目录，合并 latest 等别名。 / Use the validated real package root and deduplicate aliases.
          const files = [...new Map(result.files.filter(item => normalize(item.resolvedPath).startsWith(`${root}/`)).map(item => [normalize(item.resolvedPath), item])).values()]
          const relative = (item: NativeScannedFile) => normalize(item.resolvedPath).slice(root.length + 1)
          const file = pluginManifestPaths.map(path => files.find(item => relative(item) === path)).find(Boolean)
          const manifest = json(file?.content)
          if (!manifest) return []
          const mcpFile = files.find((item) => relative(item) === '.mcp.json')
          const hooksFile = files.find((item) => relative(item) === 'hooks/hooks.json')
          const mcpCount = Object.keys(object(json(mcpFile?.content)?.mcpServers) ?? {}).length + Object.keys(object(manifest?.mcpServers) ?? {}).length
          return [{
            kind: 'plugin', id: `plugin:${identifier}`,
            name: identity.name, marketplace: identity.marketplace, description: string(manifest?.description), enabled: setting.enabled,
            version: string(manifest?.version), scope: 'user', sourcePath: root, resolvedPath: root,
            skillCount: files.filter((item) => /^skills\/[^/]+\/SKILL\.md$/u.test(relative(item))).length,
            agentCount: files.filter((item) => /^agents\/[^/]+\.md$/u.test(relative(item))).length,
            mcpCount, hookFileCount: hookCount(object(json(hooksFile?.content)?.hooks)) + hookCount(object(manifest?.hooks)),
          }]
        })
      }
    }
    return { agentId: this.agentId, rootAvailable: result.rootAvailable, resources: resources.sort((a, b) => a.name.localeCompare(b.name)), skippedPaths: result.skippedPaths, symlinkPaths: result.symlinkPaths ?? [] }
  }

  createNewInstructionTargets(): NewInstructionTarget[] {
    return [{ agentId: this.agentId, fileName: basename(codexRules.userInstructionPath), originalPath: codexRules.userInstructionPath }]
  }

  createUserBackupPlan(report: ScanReport, selectedKinds: readonly ScanResourceKind[], skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]): AgentBackupPlan {
    const selected = new Set(selectedKinds)
    const entries: BackupPlanEntry[] = []
    if (selected.has('instruction')) {
      for (const resource of report.resources) if (resource.kind === 'instruction' && codexInstructionPath(resource.sourcePath)) {
        const path = codexInstructionPath(resource.sourcePath)!
        if (!instructionOriginalPaths || instructionOriginalPaths.includes(path)) entries.push({ modules: ['instruction'], originalPath: path, plannedOperation: 'remove' })
      }
    }
    if (selected.has('skill') || skillOriginalPaths) {
      const requested = skillOriginalPaths ? new Set(skillOriginalPaths) : null
      const links = new Set((report.symlinkPaths ?? []).map(normalize))
      for (const resource of report.resources) if (resource.kind === 'skill') {
        const originalPath = codexSkillPath(resource.sourcePath)
        if (!originalPath || (requested && !requested.has(originalPath))) continue
        entries.push({ expectedEntryType: links.has(normalize(resource.sourcePath)) ? 'symlink' : undefined, modules: ['skill'], originalPath, plannedOperation: links.has(normalize(resource.sourcePath)) ? 'remove' : 'move' })
      }
    }
    // config.toml 只在会清理其受管理条目的批次中备份。 / Back up config.toml only when this run cleans managed entries from it.
    const hasManagedMcp = selected.has('mcp') && report.resources.some((resource) => resource.kind === 'mcp' && resource.origin === 'user')
    const hasManagedPlugin = selected.has('plugin') && report.resources.some((resource) => resource.kind === 'plugin')
    const hasNativeSkill = (selected.has('skill') || Boolean(skillOriginalPaths?.length)) && report.resources.some((resource) => resource.kind === 'skill' && codexSkillPath(resource.sourcePath) && (!skillOriginalPaths || skillOriginalPaths.includes(codexSkillPath(resource.sourcePath)!)))
    if (hasManagedMcp || hasManagedPlugin || hasNativeSkill) entries.push({ modules: [...(hasManagedMcp ? ['mcp'] as const : []), ...(hasManagedPlugin ? ['plugin'] as const : []), 'agentSettings'], originalPath: configPath, plannedOperation: 'modify' })
    return { agentId: this.agentId, entries: mergeBackupEntries(entries) }
  }

  createInstructionOrganizePreparationRequest(report: ScanReport): NativePrepareInstructionOrganizeRequest {
    const sources = report.resources.flatMap((resource) => resource.kind === 'instruction' && codexInstructionPath(resource.sourcePath)
      ? [{ originalPath: codexInstructionPath(resource.sourcePath)!, sourceType: 'main' as const }] : [])
    return { agentId: this.agentId, sources: sources.sort((left, right) => left.originalPath.localeCompare(right.originalPath)).map(codexInstructionSource) }
  }

  createInstructionOrganizeRequest(report: ScanReport, backupId: string, prepared: NativePrepareInstructionOrganizeResult): NativeInstructionOrganizeRequest {
    return { ...this.createInstructionOrganizePreparationRequest(report), backupId, candidates: prepared.candidates }
  }

  createSkillOrganizeCandidates(report: ScanReport, sourceMode: SkillSourceMode = 'move') {
    const links = new Set((report.symlinkPaths ?? []).map(normalize))
    const candidates = report.resources.flatMap((resource) => {
      if (resource.kind !== 'skill') return []
      const originalPath = codexSkillPath(resource.sourcePath)
      if (!originalPath) return []
      const isSymlink = links.has(normalize(resource.sourcePath))
      // 与其他来源一致：链接目标只复制，入口仅在 Move 时删除。 / Copy link targets; remove entries only in Move mode, matching other sources.
      return [{ agentId: this.agentId, originalPath, expectedEntryType: isSymlink ? 'symlink' as const : 'directory' as const, sourceMode: isSymlink ? 'copy' as const : sourceMode, removeSource: sourceMode === 'move' }]
    })
    return { candidates: uniqueByPath(candidates) }
  }

  skillOrganizeSourceReferences(report: ScanReport, prepared: NativePrepareSkillOrganizeResult): SourceReference[] {
    return prepared.candidates.some((candidate) => candidate.agentId === this.agentId && candidate.removeSource) && report.resources.some((resource) => resource.kind === 'skill' && codexSkillPath(resource.sourcePath))
      ? [{ agentId: this.agentId, path: configPath }] : []
  }

  createSkillOrganizeNativeWrites(report: ScanReport, prepared: NativePrepareSkillOrganizeResult, snapshots: readonly SourceSnapshot[]): NativeFileWrite[] {
    const source = snapshots.find((item) => item.agentId === this.agentId && item.path === configPath)
    if (!source?.content) throw Object.assign(new Error('missing config'), { code: 'preconditionFailed', params: { reason: 'missing config' } })
    parse(source.content)
    const paths = codexSkillConfigPaths(report, prepared)
    if (!paths.size) return []
    const content = removeSkillsConfigEntries(source.content, paths)
    return content === source.content ? [] : [{ agentId: this.agentId, originalPath: configPath, expectedChecksum: source.checksum, content }]
  }

  createSkillOrganizeRequest(prepared: NativePrepareSkillOrganizeResult, backupId: string, decisions: readonly SkillConflictDecision[], nativeWrites: readonly NativeFileWrite[] = []): NativeOrganizeSkillsRequest {
    return { backupId, candidates: prepared.candidates, decisions: [...decisions], nativeWrites: [...nativeWrites] }
  }

  createResourceOrganizePreparationRequest(report: ScanReport, selectedKinds: readonly ScanResourceKind[], purpose: 'organize' | 'libraryOnly' = 'organize'): ResourcePreparationIntent {
    const selected = new Set(selectedKinds)
    // 仅入库可读取宿主或插件配置；原生整理仍仅允许用户 MCP。 / Import may read host/plugin entries; organization remains user-only.
    return {
      mcps: selected.has('mcp') ? report.resources.flatMap((resource) => resource.kind === 'mcp' && (purpose === 'libraryOnly' || resource.origin === 'user')
        ? [{ agentId: this.agentId, name: resource.name, originalPath: configPath }] : []) : [],
      plugins: selected.has('plugin') ? report.resources.flatMap((resource) => resource.kind === 'plugin'
        ? [{ agentId: this.agentId, identifier: pluginIdentifier(resource.id), name: resource.name, originalPath: codexPluginPath(resource.sourcePath) ?? '', settingsPath: configPath }]
        : []).filter((candidate) => candidate.originalPath.length > 0) : [],
    }
  }

  resourceSourceReferences(request: ResourcePreparationIntent): SourceReference[] {
    const references = [
      ...(request.mcps.length || request.plugins.length ? [{ agentId: this.agentId, path: configPath }] : []),
      // Plugin cache 仅用于读取 manifest/catalog；允许受边界约束的版本别名软链接。 / Plugin cache is read only for manifest/catalog, so allow bounded version-alias links.
      ...request.plugins.map((plugin) => ({ agentId: this.agentId, allowReadOnlySymlinks: true, path: plugin.originalPath })),
    ]
    return [...new Map(references.map((item) => [item.path, item])).values()]
  }

  resolveResourceSources(request: ResourcePreparationIntent, snapshots: readonly SourceSnapshot[]): NativePrepareResourceOrganizeRequest {
    const source = snapshots.find((item) => item.agentId === this.agentId && item.path === configPath)
    if (!source?.content) throw Object.assign(new Error('missing config'), { code: 'preconditionFailed', params: { reason: 'missing config' } })
    const config = object(parse(source.content))
    if (!config) throw Object.assign(new Error('invalid config'), { code: 'preconditionFailed', params: { reason: 'invalid config' } })
    const servers = object(config.mcp_servers)
    const snapshot = (path: string) => {
      const found = snapshots.find((item) => item.agentId === this.agentId && item.path === path)
      if (!found) throw Object.assign(new Error('missing source'), { code: 'preconditionFailed', params: { reason: 'missing source' } })
      return found
    }
    return { mcps: request.mcps.map((candidate) => {
      const definition = object(servers?.[candidate.name])
      if (!definition) throw Object.assign(new Error('missing MCP'), { code: 'preconditionFailed', params: { reason: 'missing MCP' } })
      const definitionTransport = typeof definition.command === 'string' ? 'stdio' : typeof definition.url === 'string' ? 'streamableHttp' : null
      if (!definitionTransport) throw Object.assign(new Error('invalid MCP transport'), { code: 'preconditionFailed', params: { reason: 'invalid MCP transport' } })
      return { ...candidate, source, definition, definitionTransport }
    }), plugins: request.plugins.map((candidate) => {
      const pluginSource = snapshot(candidate.originalPath)
      const manifests = pluginManifestPaths.filter(path => Object.hasOwn(pluginSource.textFiles, path) || pluginSource.files.some(file => file.path === path)).map(path => {
        const result = readPluginManifest(pluginSource.textFiles[path], candidate.identifier.split('@')[0])
        if (result.reason) throw Object.assign(new Error(result.reason), { code: 'preconditionFailed', params: { reason: result.reason } })
        return result.manifest!
      })
      const manifest = manifests[0]
      if (!manifest) throw Object.assign(new Error('missingFiles'), { code: 'preconditionFailed', params: { reason: 'missingFiles' } })
      const setting = object(object(config.plugins)?.[candidate.identifier])
      if (typeof setting?.enabled !== 'boolean') throw Object.assign(new Error('missing plugin setting'), { code: 'preconditionFailed', params: { reason: 'missing plugin setting' } })
      return { ...candidate, source: pluginSource, settings: source, manifest, catalog: codexPluginCatalog(pluginSource), libraryResourceId: this.pluginLibraryResourceId(candidate.name, candidate.identifier), nativeEnabled: setting.enabled }
    }) }
  }

  createResourceOrganizeRequest(report: ScanReport, _selectedKinds: readonly ScanResourceKind[], backupId: string, prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[], deferredSkills?: NativePrepareSkillOrganizeResult): NativeResourceOrganizeRequest {
    const writes = createCodexResourceWrites(prepared, deferredSkills ? codexSkillConfigPaths(report, deferredSkills) : new Set())
    return { mcps: prepared.mcps, plugins: prepared.plugins, backupId, decisions: [...decisions], nativeWrites: writes, prepared }
  }
}

function readSkills(result: NativeScanResult): ScanSkill[] {
  const resources: ScanSkill[] = result.files.filter((file) => skillFilePattern.test(normalize(file.sourcePath))).map((file) => {
    const path = dirname(normalize(file.sourcePath))
    const name = basename(path)
    const description = skillDescription(file.content)
    const preload = description ? `${name}\n${description}` : name
    const extras = result.files.filter((item) => normalize(item.sourcePath).startsWith(`${path}/`) && item.sourcePath !== file.sourcePath)
    return { kind: 'skill', id: `skill:${normalize(file.sourcePath)}`, name, description, fullLoadBytes: file.sizeBytes, fullLoadTokens: tokens(file.content), preloadBytes: encoder.encode(preload).length, preloadTokens: tokens(preload), extraFileCount: extras.length, extraFileBytes: extras.reduce((total, item) => total + item.sizeBytes, 0), sourcePath: dirname(file.sourcePath), resolvedPath: dirname(file.resolvedPath) }
  })
  for (const link of result.danglingLinks ?? []) {
    if (!skillLinkPattern.test(normalize(link.sourcePath))) continue
    resources.push({ kind: 'skill', id: `skill:${normalize(link.sourcePath)}`, name: basename(link.sourcePath), description: null, linkStatus: 'unavailable', fullLoadBytes: 0, fullLoadTokens: 0, preloadBytes: 0, preloadTokens: 0, extraFileCount: 0, extraFileBytes: 0, sourcePath: link.sourcePath, resolvedPath: link.sourcePath })
  }
  return resources
}

function readConfig(files: NativeScannedFile[]) {
  const file = files.find((item) => normalize(item.sourcePath).endsWith(`/${configPath}`))
  if (!file) return null
  if (file.content === null) throw new Error('scanFailed')
  return { file, value: parse(file.content) }
}
function pluginIdentity(identifier: string) {
  const parts = identifier.split('@')
  return parts.length === 2 && parts.every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(part)) ? { name: parts[0], marketplace: parts[1] } : null
}
function hookCount(hooks: Record<string, unknown> | null): number {
  // 内联配置可包含 hooks 包装层，统一按事件下的动作计数。 / Inline config may wrap events in hooks; count handlers in either shape.
  const events = object(hooks?.hooks) ?? hooks
  return Object.values(events ?? {}).reduce<number>((total, matchers) => total + (Array.isArray(matchers) ? matchers.reduce<number>((sum, matcher) => sum + (Array.isArray(object(matcher)?.hooks) ? (object(matcher)!.hooks as unknown[]).length : 0), 0) : 0), 0)
}
function object(value: unknown): Record<string, unknown> | null { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null }
function json(content: string | null | undefined): Record<string, unknown> | null { try { return object(JSON.parse(content ?? '')) } catch { return null } }
function string(value: unknown): string | null { return typeof value === 'string' ? value : null }
function normalize(path: string): string { return path.replaceAll('\\', '/') }
function basename(path: string): string { return normalize(path).split('/').at(-1) ?? path }
function dirname(path: string): string { return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))) }
function tokens(content: string | null): number { return estimateTokensFromBytes(encoder.encode(content ?? '').byteLength) }

function codexInstructionPath(sourcePath: string): string | null {
  const normalized = normalize(sourcePath)
  return codexRules.instructionFiles.find(path => normalized.endsWith(`/${path}`)) ?? null
}

function codexSkillPath(sourcePath: string): string | null {
  const normalized = normalize(sourcePath)
  const match = normalized.match(skillPathPattern)
  return match ? `${codexRules.skillRoot}/${match[1]}` : null
}

function codexPluginPath(sourcePath: string): string | null {
  const normalized = normalize(sourcePath)
  const match = normalized.match(pluginPathPattern)
  return match ? `${codexRules.pluginRoots[0]}/${match[1]}` : null
}

function pluginIdentifier(resourceId: string): string { return resourceId.replace(/^plugin:/u, '') }
function slug(value: string): string { return value.replace(/[^a-zA-Z0-9]/gu, '-').toLowerCase().replace(/^-+|-+$/gu, '') }

function codexInstructionSource(source: { originalPath: string, sourceType: 'main' }): InstructionOrganizeSource {
  return {
    ...source,
    note: 'Imported from Codex during initialization. / 初始化时从 Codex 导入。',
    moduleFileName: `codex-main-${source.originalPath.split('/').at(-1)}`,
    removeSource: true,
  }
}

function mergeBackupEntries(entries: readonly BackupPlanEntry[]): BackupPlanEntry[] {
  const merged = new Map<string, BackupPlanEntry>()
  for (const entry of entries) {
    const current = merged.get(entry.originalPath)
    merged.set(entry.originalPath, current ? {
      ...current,
      modules: [...new Set([...current.modules, ...entry.modules])],
    } : entry)
  }
  return [...merged.values()]
}

function uniqueByPath<T extends { originalPath: string }>(candidates: readonly T[]): T[] {
  return [...new Map(candidates.map((candidate) => [candidate.originalPath, candidate])).values()]
    .sort((left, right) => left.originalPath.localeCompare(right.originalPath))
}

function pluginMcpNames(files: readonly NativeScannedFile[]): Set<string> {
  const names = new Set<string>()
  for (const file of files) {
    if (!pluginMcpFilePattern.test(normalize(file.sourcePath))) continue
    const config = json(file.content)
    for (const name of Object.keys(object(config?.mcpServers) ?? {})) names.add(name)
  }
  return names
}

function isHostManagedMcp(name: string, definition: Record<string, unknown>): boolean {
  return name === 'node_repl'
    && typeof definition.command === 'string'
    && definition.command.includes('ChatGPT.app/')
}

function codexSkillConfigPaths(report: ScanReport, prepared: NativePrepareSkillOrganizeResult): Set<string> {
  return new Set(prepared.candidates.filter((candidate) => candidate.agentId === 'codex' && candidate.removeSource).flatMap((candidate) => {
    const resource = report.resources.find((item) => item.kind === 'skill' && codexSkillPath(item.sourcePath) === candidate.originalPath)
    return resource ? [`${normalize(resource.sourcePath)}/SKILL.md`] : []
  }))
}

function createCodexResourceWrites(prepared: NativePrepareResourceOrganizeResult, deferredSkillPaths: ReadonlySet<string>): NativeFileWrite[] {
  const source = prepared.mcps[0]?.source ?? prepared.plugins[0]?.settings
  if (!source?.content) throw Object.assign(new Error('missing config'), { code: 'preconditionFailed', params: { reason: 'missing config' } })
  if (prepared.mcps.some((candidate) => candidate.source.path !== source.path || candidate.source.checksum !== source.checksum)
    || prepared.plugins.some((candidate) => candidate.settings.path !== source.path || candidate.settings.checksum !== source.checksum)) throw new Error('multiple config sources')
  let content = removeSkillsConfigEntries(source.content, deferredSkillPaths)
  content = prepared.mcps.reduce((current, candidate) => candidate.userSkip ? current : removeTomlTable(current, 'mcp_servers', candidate.name), content)
  for (const plugin of prepared.plugins) {
    if (!plugin.userSkip && (plugin.userEnabled || plugin.libraryAction === 'register')) content = setTomlTableBoolean(content, 'plugins', plugin.identifier, 'enabled', false)
  }
  // 首次入库仍提交原值，满足执行端配置快照校验。 / Submit unchanged settings on registration for native snapshot validation.
  const requiresWrite = prepared.mcps.some(candidate => !candidate.userSkip) || prepared.plugins.some(plugin => !plugin.userSkip && (plugin.userEnabled || plugin.libraryAction === 'register'))
  return !requiresWrite && content === source.content ? [] : [{ agentId: source.agentId, originalPath: source.path, expectedChecksum: source.checksum, content }]
}

function setTomlTableBoolean(content: string, root: string, name: string, key: string, value: boolean): string {
  const quoted = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const header = new RegExp(`^\\s*\\[${root.replace('.', '\\.')}(?:\\.${quoted}|\\.["']${quoted}["'])\\]$`, 'u')
  return splitTomlBlocks(content).map((block) => {
    if (!block.header || !header.test(block.header)) return block.text
    const enabled = new RegExp(`^(\\s*${key}\\s*=\\s*)(?:true|false)(\\s*(?:#.*)?(?:\\r?\\n|$))`, 'mu')
    return enabled.test(block.text) ? block.text.replace(enabled, `$1${value}$2`) : `${block.text}${key} = ${value}\n`
  }).join('')
}

function codexPluginCatalog(snapshot: SourceSnapshot): Record<string, unknown[]> {
  const paths = (test: (path: string) => boolean) => snapshot.files.filter((file) => test(file.path)).map(({ path }) => ({ path }))
  return {
    skills: snapshot.files.filter(({ path }) => /^skills\/[^/]+\/SKILL\.md$/u.test(path)).map(({ path, sizeBytes }) => ({ path, sizeBytes, estimatedTokens: estimateTokensFromBytes(sizeBytes) })),
    mcpServers: paths((path) => path === '.mcp.json'),
    hooks: paths((path) => path === 'hooks/hooks.json'),
    agents: paths((path) => /^agents\/[^/]+\.md$/u.test(path)),
  }
}

/** 仅移除匹配的 array-table 段落，保留其余 TOML 的注释、顺序与空白。 / Remove only matching array-table blocks and retain all other TOML formatting. */
function removeSkillsConfigEntries(content: string, skillPaths: ReadonlySet<string>): string {
  return splitTomlBlocks(content).flatMap((block) => {
    if (block.header !== '[[skills.config]]') return [block.text]
    const match = block.text.match(/^\s*path\s*=\s*["']([^"']+)["']/mu)
    return match && skillPaths.has(normalize(match[1])) ? [] : [block.text]
  }).join('')
}

function removeTomlTable(content: string, root: string, name: string): string {
  const quoted = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const bare = name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const header = new RegExp(`^\\s*\\[${root.replace('.', '\\.')}(?:\\.${bare}|\\.["']${quoted}["'])(?:\\.|\\])`, 'u')
  return splitTomlBlocks(content).flatMap((block) => block.header && header.test(block.header) ? [] : [block.text]).join('')
}

function splitTomlBlocks(content: string): { header: string | null, text: string }[] {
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
