import { apiConfiguration } from './api-config'
import { instructionTypes } from './instruction-types'
import { presetSupportsAgent } from '../../domain/preset-scope'
import { projectClearWrites } from '../project-clear'
import { skillDescription } from '../skill-metadata'
import { claudeRules, pathSuffixPattern } from '../agent-rules'
import { userSettingsPath, readAgentSettings, changeAgentSetting } from './agent-settings'
import { discoverProjectImports } from '../project-auto-import'
import { existingProjectResources } from '../project-existing'
import { missingUserPlugins, addMissingUserPlugins } from './missing-user-plugins'
import { validatePluginAvailability } from './plugin-validation'
import { projectPlugins, toggleProjectPlugin, managedProjectPluginIdentifiers } from './project-plugin'
import { discovery, parseDiscoveryVersion } from './discovery'
import { configurationModifiedResources, configurationResourcePaths, createProjectPlan, projectInstructionPath } from './project-plan'
import { projectHistoryRequest, interpretProjectHistory } from './project-discovery'
import { parseSession, sessionResumeCommand } from './project-session'
import { planInstructionSources } from './instruction-plan'
import { resourceSourceReferences, resolveResourceSources, createResourceWrites, pluginLibraryResourceId } from './resource-plan'
import type { AgentAdapter } from '../../application/ports/agent-adapter'
import type { NativeDanglingLink, NativeScanRequest, NativeScanResult, NativeScannedFile } from '../../contracts/native-scan'
import type { ScanInstruction, ScanMcp, ScanPlugin, ScanReport, ScanResource, ScanSkill } from '../../contracts/scan-result'
import type { ScanResourceKind } from '../../contracts/scan-result'
import type { AgentBackupPlan, BackupPlanEntry } from '../../contracts/backup'
import type { InstructionSourceIntent, NativeInstructionOrganizeRequest, NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult } from '../../contracts/instruction-organize'
import type { NativeOrganizeSkillsRequest, NativePrepareSkillOrganizeRequest, NativePrepareSkillOrganizeResult, SkillConflictDecision, SkillSourceMode } from '../../contracts/skill-organize'
import type { ResourcePreparationIntent, NativeResourceOrganizeRequest, NativePrepareResourceOrganizeResult, ResourceConflictDecision } from '../../contracts/resource-organize'
import type { NewInstructionTarget } from '../../contracts/new-instruction'
import { estimateTokensFromBytes } from '../../domain/token-estimate'

const skillFilePattern = pathSuffixPattern(claudeRules.skillRoot, '/[^/]+/SKILL\\.md')
const skillLinkPattern = pathSuffixPattern(claudeRules.skillRoot, '/([^/]+)')
const instructionRulePattern = pathSuffixPattern(claudeRules.instructionRoots[0], '/.*\\.md')

const textEncoder = new TextEncoder()
const pathsByKind: Record<ScanResourceKind, string[]> = {
  instruction: [claudeRules.userInstructionPath, claudeRules.instructionRoots[0]],
  skill: [claudeRules.skillRoot],
  mcp: [claudeRules.userMcpPath],
  plugin: [claudeRules.pluginConfigPath, claudeRules.pluginRegistryPath],
}
export class ClaudeAdapter implements AgentAdapter {
  readonly apiConfiguration = apiConfiguration
  createProjectClearWrites(check: import('../../contracts/project-write').ProjectClearCheck) { return projectClearWrites(check, claudeRules, JSON.parse, value => JSON.stringify(value, null, 2) + '\n') }
  readonly userSettingsPath = userSettingsPath
  readAgentSettings = readAgentSettings
  changeAgentSetting = changeAgentSetting
  readonly pluginConfigurationPath = claudeRules.pluginConfigPath
  readonly discovery = discovery
  readonly parseDiscoveryVersion = parseDiscoveryVersion
  readonly latestVersionSource = { kind: 'npmDistTag', packageName: '@anthropic-ai/claude-code', tag: 'latest' } as const

  readonly sessionDeleteSupported = true
  parseSession = parseSession
  sessionResumeCommand = sessionResumeCommand
  readonly projectHistoryRequest = projectHistoryRequest
  interpretProjectHistory = interpretProjectHistory
  readonly projectInstructionPath = projectInstructionPath
  readonly userInstructionPath = claudeRules.userInstructionPath
  readonly instructionTypes = instructionTypes
  configurationResourcePaths = configurationResourcePaths
  configurationModifiedResources = configurationModifiedResources
  missingUserPlugins = missingUserPlugins
  addMissingUserPlugins = addMissingUserPlugins
  validatePluginAvailability = validatePluginAvailability
  editMcp(text: string, name: string, value: Record<string, unknown>) { const document = JSON.parse(text); (document.mcpServers as Record<string, unknown>)[name] = value; return JSON.stringify(document, null, 2) + '\n' }
  previewMcp(text: string, name: string) { return (JSON.parse(text).mcpServers as Record<string, unknown> | undefined)?.[name] }
  readonly userImportPaths = { skillRoot: claudeRules.skillRoot, mcpPaths: [claudeRules.userMcpPath] }
  readonly projectImportPaths = { skillRoot: claudeRules.projectSkillRoot, mcpPaths: [claudeRules.projectMcpPath] }
  discoverProjectImports(scan: import('../../contracts/project-auto-import').AutoImportScan) { return discoverProjectImports(scan, 'mcpServers', file => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? [])))) }
  existingProjectResources(inspection: import('../../contracts/project-existing').ProjectResourceInspection, scope: import('../../contracts/project-write').ConfigurationScope = 'project') { return existingProjectResources(inspection, scope === 'user' ? [claudeRules.skillRoot] : [claudeRules.projectSkillRoot, ...claudeRules.projectCompatibleSkillRoots], scope === 'user' ? claudeRules.userMcpPath : claudeRules.projectMcpPath, 'mcpServers', file => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes ?? [])))) }
  managedProjectPluginIdentifiers = managedProjectPluginIdentifiers
  projectPlugins = projectPlugins
  toggleProjectPlugin = toggleProjectPlugin
  createProjectPlan = createProjectPlan
  resourceSourceReferences = resourceSourceReferences
  resolveResourceSources = resolveResourceSources
  pluginLibraryResourceId = pluginLibraryResourceId
  readonly agentId = 'claude' as const
  readonly supportStatus = 'supported' as const

  supportsLibraryResource(resource: import('../../contracts/library').LibraryResource): boolean {
    if (resource.kind === 'preset') return Boolean(resource.preset && presetSupportsAgent(resource.preset, this.agentId))
    return resource.kind !== 'plugin' || resource.id.startsWith('plugin/claude/')
  }

  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest {
    return {
      agentId: this.agentId,
      relativePaths: pathsByKind[kind],
    }
  }

  createNewInstructionTargets(): NewInstructionTarget[] {
    // 新提示词只写入 Claude 的唯一用户级主文件，不触及 rules 与引用文件。 / New prompts only write Claude's single user main file, never rules or included files.
    return [{ agentId: this.agentId, fileName: basename(claudeRules.userInstructionPath), originalPath: claudeRules.userInstructionPath }]
  }

  createUserBackupPlan(report: ScanReport, selectedKinds: readonly ScanResourceKind[], skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]): AgentBackupPlan {
    const selected = new Set(selectedKinds)
    const entries: BackupPlanEntry[] = []
    const resources = report.resources

    if (selected.has('instruction') || instructionOriginalPaths) {
      const selectedInstructionPaths = instructionOriginalPaths ? new Set(instructionOriginalPaths) : null
      for (const resource of resources) {
        if (resource.kind !== 'instruction') continue
        if (isEmptyMainInstruction(resource)) continue
        const originalPath = userClaudeInstructionPath(resource)
        if (originalPath && selectedInstructionPaths && !selectedInstructionPaths.has(originalPath)) continue
        if (originalPath) entries.push({ modules: ['instruction'], originalPath, plannedOperation: 'remove' })
      }
    }

    if (selected.has('skill') || skillOriginalPaths) {
      const selectedSkillPaths = skillOriginalPaths ? new Set(skillOriginalPaths) : null
      const symlinkPaths = new Set((report.symlinkPaths ?? []).map(normalizeAbsolutePath))
      for (const resource of resources) {
        if (resource.kind !== 'skill') continue
        const originalPath = userSkillPath(resource.sourcePath)
        if (!originalPath) continue
        if (selectedSkillPaths && !selectedSkillPaths.has(originalPath)) continue
        if (symlinkPaths.has(normalizeAbsolutePath(resource.sourcePath))) {
          entries.push({ expectedEntryType: 'symlink', modules: ['skill'], originalPath, plannedOperation: 'remove' })
          continue
        }
        entries.push({ modules: ['skill'], originalPath, plannedOperation: 'move' })
      }
    }

    if (selected.has('plugin') && resources.some((resource) => resource.kind === 'plugin')) {
      entries.push({ modules: ['plugin'], originalPath: claudeRules.pluginConfigPath, plannedOperation: 'modify' })
    }
    if (selected.has('mcp') && resources.some((resource) => resource.kind === 'mcp')) {
      entries.push({ modules: ['mcp'], originalPath: claudeRules.userMcpPath, plannedOperation: 'modify' })
    }

    return { agentId: this.agentId, entries: mergeBackupPlanEntries(entries) }
  }

  createInstructionOrganizePreparationRequest(report: ScanReport): NativePrepareInstructionOrganizeRequest {
    const sources = report.resources
      .flatMap((resource) => {
        if (resource.kind !== 'instruction') return []
        if (isEmptyMainInstruction(resource)) return []
        const originalPath = userClaudeInstructionPath(resource)
        return originalPath ? [{ originalPath, sourceType: resource.type }] : []
      })

    const sourceByPath = new Map<string, InstructionSourceIntent>()
    for (const source of sources) sourceByPath.set(source.originalPath, source)

    return {
      agentId: this.agentId,
      sources: planInstructionSources([...sourceByPath.values()].sort((left, right) => left.originalPath.localeCompare(right.originalPath))),
    }
  }

  createInstructionOrganizeRequest(
    report: ScanReport,
    backupId: string,
    prepared: NativePrepareInstructionOrganizeResult,
  ): NativeInstructionOrganizeRequest {
    return {
      ...this.createInstructionOrganizePreparationRequest(report),
      backupId,
      candidates: prepared.candidates,
    }
  }

  createSkillOrganizeCandidates(report: ScanReport, sourceMode: SkillSourceMode = 'move'): NativePrepareSkillOrganizeRequest {
    const symlinkPaths = new Set((report.symlinkPaths ?? []).map(normalizeAbsolutePath))
    const candidates = report.resources.flatMap((resource) => {
      if (resource.kind !== 'skill') return []
      const originalPath = userSkillPath(resource.sourcePath)
      if (!originalPath) return []
      const isSymlink = symlinkPaths.has(normalizeAbsolutePath(resource.sourcePath))
      return [{
        agentId: this.agentId,
        originalPath,
        expectedEntryType: isSymlink ? 'symlink' as const : 'directory' as const,
        // 软链接只复制其目标实体；选中整理后删除链接节点，不操作目标来源。 / Links copy their target entity and only remove the selected link node.
        sourceMode: isSymlink ? 'copy' as const : sourceMode,
        removeSource: sourceMode === 'move',
      }]
    })
    const byPath = new Map(candidates.map((candidate) => [candidate.originalPath, candidate]))
    return { candidates: [...byPath.values()].sort((left, right) => left.originalPath.localeCompare(right.originalPath)) }
  }

  createSkillOrganizeRequest(
    prepared: NativePrepareSkillOrganizeResult,
    backupId: string,
    decisions: readonly SkillConflictDecision[],
  ): NativeOrganizeSkillsRequest {
    return {
      backupId,
      candidates: prepared.candidates,
      decisions: [...decisions],
      nativeWrites: [],
    }
  }

  createResourceOrganizePreparationRequest(report: ScanReport, selectedKinds: readonly ScanResourceKind[]): ResourcePreparationIntent {
    const selected = new Set(selectedKinds)
    return {
      mcps: selected.has('mcp') ? report.resources.flatMap((resource) => resource.kind === 'mcp'
        ? [{ agentId: this.agentId, name: resource.name, originalPath: claudeRules.userMcpPath }]
        : []) : [],
      plugins: selected.has('plugin') ? report.resources.flatMap((resource) => resource.kind === 'plugin'
        ? [{
            agentId: this.agentId,
            identifier: pluginIdentifierFromScanId(resource.id),
            name: resource.name,
            originalPath: userClaudePluginPath(resource.sourcePath) ?? '',
            settingsPath: claudeRules.pluginConfigPath,
          }]
        : []).filter((candidate) => candidate.originalPath.length > 0) : [],
    }
  }

  createResourceOrganizeRequest(
    _report: ScanReport,
    _selectedKinds: readonly ScanResourceKind[],
    backupId: string,
    prepared: NativePrepareResourceOrganizeResult,
    decisions: readonly ResourceConflictDecision[],
  ): NativeResourceOrganizeRequest {
    return { mcps: prepared.mcps, plugins: prepared.plugins, nativeWrites: createResourceWrites(prepared), backupId, decisions: [...decisions], prepared }
  }

  createFollowUpUserScanRequest(kind: ScanResourceKind, result: NativeScanResult): NativeScanRequest | null {
    const files = result.files.map((file) => ({ ...file, normalizedPath: normalizePath(file.sourcePath) }))
    if (kind === 'plugin') {
      const userHome = userHomeFromPluginFiles(files)
      if (!userHome) return null

      const relativePaths = installedUserPlugins(files)
        .map((plugin) => relativePathFromClaudeCache(plugin.installPath, userHome))
        .filter((path): path is string => path !== null)
      return relativePaths.length > 0 ? { agentId: this.agentId, relativePaths } : null
    }

    if (kind !== 'instruction') return null

    const userHome = userHomeFromInstructionFiles(files)
    if (!userHome) return null

    const exactFilePaths = collectClaudeMdImportPaths(files, userHome)

    return exactFilePaths.length > 0 ? { agentId: this.agentId, exactFilePaths, relativePaths: [] } : null
  }

  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport {
    const files = result.files.map((file) => ({ ...file, normalizedPath: normalizePath(file.sourcePath) }))
    const resources: ScanResource[] = kind === 'instruction'
      ? this.readInstructions(files)
      : kind === 'skill'
        ? this.readSkills(files, result.danglingLinks ?? [])
        : kind === 'mcp'
          ? this.readMcps(files)
          : this.readPlugins(files)

    return {
      agentId: this.agentId,
      rootAvailable: result.rootAvailable,
      resources: resources.sort(compareScanResources),
      skippedPaths: result.skippedPaths,
      symlinkPaths: result.symlinkPaths ?? [],
    }
  }

  private readInstructions(files: NormalizedFile[]): ScanResource[] {
    const userHome = userHomeFromInstructionFiles(files)
    const importedPaths = userHome
      ? new Set(collectClaudeMdImportPaths(files, userHome))
      : new Set<string>()

    return files
      .filter((file) => isNativeInstruction(file) || importedPaths.has(normalizeAbsolutePath(file.sourcePath)))
      .map((file) => ({
        fullLoadBytes: file.sizeBytes,
        fullLoadTokens: estimateTokens(file.content),
        id: `instruction:${file.normalizedPath}`,
        importOrigin: isNativeInstruction(file) ? null : 'claudeMdReference' as const,
        kind: 'instruction' as const,
        name: basename(file.normalizedPath),
        resolvedPath: file.resolvedPath,
        sourcePath: file.sourcePath,
        type: instructionType(file),
      }))
  }

  private readSkills(files: NormalizedFile[], danglingLinks: NativeDanglingLink[]): ScanSkill[] {
    const availableSkills = files
      .filter((file) => skillFilePattern.test(file.normalizedPath))
      .map((skillFile) => {
        const skillPath = dirname(skillFile.normalizedPath)
        const name = basename(skillPath)
        const description = skillDescription(skillFile.content)
        const extraFiles = files.filter((file) => file.normalizedPath.startsWith(`${skillPath}/`) && file.normalizedPath !== skillFile.normalizedPath)
        const preload = description ? `${name}\n${description}` : name

        return {
          description,
          extraFileBytes: extraFiles.reduce((total, file) => total + file.sizeBytes, 0),
          extraFileCount: extraFiles.length,
          fullLoadBytes: skillFile.sizeBytes,
          fullLoadTokens: estimateTokens(skillFile.content),
          id: `skill:${skillFile.normalizedPath}`,
          kind: 'skill' as const,
          name,
          preloadBytes: byteLength(preload),
          preloadTokens: estimateTokens(preload),
          resolvedPath: dirname(skillFile.resolvedPath),
          sourcePath: dirname(skillFile.sourcePath),
        }
      })
    const unavailableSkills = danglingLinks.flatMap((link) => unavailableClaudeSkill(link))

    return [...availableSkills, ...unavailableSkills]
  }

  private readMcps(files: NormalizedFile[]): ScanMcp[] {
    const config = files.find((file) => file.normalizedPath.endsWith(`/${claudeRules.userMcpPath}`))
    const mcpServers = getObject(safeJson(config?.content)?.mcpServers)
    if (!mcpServers || !config) return []

    return Object.entries(mcpServers).flatMap(([name, definition]) => {
      const record = getObject(definition)
      if (!record) return []
      const transport = typeof record.command === 'string'
        ? 'stdio'
        : typeof record.url === 'string'
          ? 'streamableHttp'
          : 'unknown'

      return [{
        description: typeof record.description === 'string' ? record.description : null,
        id: `mcp:${name}`,
        kind: 'mcp' as const,
        name,
        resolvedPath: config.resolvedPath,
        sourcePath: config.sourcePath,
        transport,
      }]
    })
  }

  private readPlugins(files: NormalizedFile[]): ScanPlugin[] {
    const settings = files.find((file) => file.normalizedPath.endsWith(`/${claudeRules.pluginConfigPath}`))
    const enabledPlugins = getObject(safeJson(settings?.content)?.enabledPlugins) ?? {}

    const plugins = installedUserPlugins(files)
      .flatMap((plugin) => {
        const pluginPath = normalizeAbsolutePath(plugin.installPath)
        const pluginFiles = files.filter((file) => isPathAtOrBelow(file.sourcePath, pluginPath))
        const manifestFile = pluginFiles.find((file) => file.normalizedPath.endsWith(`/${claudeRules.pluginManifestPaths[0]}`))
        const manifest = getObject(safeJson(manifestFile?.content))
        // 安装登记定义 Plugin 身份；manifest 仅补充元数据，允许官方的无 manifest Plugin。 / Registry defines identity; manifest only enriches metadata and may be absent.
        if ((manifestFile && !manifest) || !hasPluginComponent(pluginFiles, pluginPath)) return []
        const agentCount = pluginAgentCount(pluginFiles, pluginPath)
        const skillCount = pluginSkillCount(pluginFiles, pluginPath)
        const mcpCount = pluginMcpServerCount(pluginFiles, manifest)
        const hookFileCount = pluginHookCount(pluginFiles, pluginPath, manifest)

        return [{
          agentCount,
          description: typeof manifest?.description === 'string' ? manifest.description : null,
          enabled: enabledValue(plugin.identifier, enabledPlugins),
          hookFileCount,
          id: `plugin:${plugin.identifier}`,
          kind: 'plugin' as const,
          marketplace: plugin.marketplace,
          mcpCount,
          name: plugin.name,
          resolvedPath: manifestFile ? dirname(dirname(manifestFile.resolvedPath)) : plugin.installPath,
          scope: plugin.scope,
          skillCount,
          sourcePath: manifestFile ? dirname(dirname(manifestFile.sourcePath)) : plugin.installPath,
          version: plugin.version ?? (typeof manifest?.version === 'string' ? manifest.version : null),
        }]
      })

    const pluginsById = new Map<string, ScanPlugin>()
    for (const plugin of plugins) {
      if (!pluginsById.has(plugin.id)) pluginsById.set(plugin.id, plugin)
    }
    return [...pluginsById.values()]
  }
}

function userSkillPath(sourcePath: string): string | null {
  const normalizedPath = normalizeAbsolutePath(sourcePath)
  const marker = `/${claudeRules.skillRoot}/`
  const markerIndex = normalizedPath.indexOf(marker)
  if (markerIndex < 0) return null
  const skillName = normalizedPath.slice(markerIndex + marker.length)
  return skillName && !skillName.includes('/') ? `${claudeRules.skillRoot}/${skillName}` : null
}

function unavailableClaudeSkill(link: NativeDanglingLink): ScanSkill[] {
  const sourcePath = normalizeAbsolutePath(link.sourcePath)
  const match = sourcePath.match(skillLinkPattern)
  if (!match) return []
  const name = match[1]
  return [{
    description: null,
    extraFileBytes: 0,
    extraFileCount: 0,
    fullLoadBytes: 0,
    fullLoadTokens: 0,
    id: `skill:${sourcePath}`,
    kind: 'skill',
    linkStatus: 'unavailable',
    name,
    preloadBytes: 0,
    preloadTokens: 0,
    resolvedPath: link.sourcePath,
    sourcePath: link.sourcePath,
  }]
}

function userClaudeInstructionPath(resource: ScanInstruction): string | null {
  const normalizedPath = normalizeAbsolutePath(resource.sourcePath)
  const marker = `/${claudeRules.scanRoot}/`
  const markerIndex = normalizedPath.indexOf(marker)
  if (markerIndex < 0) return null

  const originalPath = normalizedPath.slice(markerIndex + 1)
  if (!originalPath.startsWith(`${claudeRules.scanRoot}/`) || originalPath.includes('/../')) return null
  return originalPath
}

function userClaudePluginPath(sourcePath: string): string | null {
  const normalizedPath = normalizeAbsolutePath(sourcePath)
  const marker = `/${claudeRules.scanRoot}/`
  const markerIndex = normalizedPath.indexOf(marker)
  if (markerIndex < 0) return null
  const relativePath = normalizedPath.slice(markerIndex + 1)
  return relativePath.startsWith(`${claudeRules.pluginRegistryPath.slice(0, claudeRules.pluginRegistryPath.lastIndexOf("/"))}/`) && !relativePath.includes('/../') ? relativePath : null
}

function pluginIdentifierFromScanId(id: string): string {
  return id.startsWith('plugin:') ? id.slice('plugin:'.length).split(':')[0] : id
}

/** 空主文件保留在扫描结果中，但没有可复用正文，不进入备份或整理。 */
function isEmptyMainInstruction(resource: ScanInstruction): boolean {
  return resource.type === 'main' && resource.fullLoadBytes === 0
}

function mergeBackupPlanEntries(entries: BackupPlanEntry[]): BackupPlanEntry[] {
  const byPath = new Map<string, BackupPlanEntry>()
  for (const entry of entries) {
    const existing = byPath.get(entry.originalPath)
    if (!existing) {
      byPath.set(entry.originalPath, { ...entry, modules: [...entry.modules] })
      continue
    }
    existing.modules = [...new Set([...existing.modules, ...entry.modules])]
  }
  return [...byPath.values()].sort((left, right) => left.originalPath.localeCompare(right.originalPath))
}

interface NormalizedFile extends NativeScannedFile {
  normalizedPath: string
}

interface InstalledUserPlugin {
  identifier: string
  installPath: string
  marketplace: string
  name: string
  scope: string
  version: string | null
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/')
}

function isNativeInstruction(file: NormalizedFile): boolean {
  return file.normalizedPath.endsWith(`/${claudeRules.userInstructionPath}`) || instructionRulePattern.test(file.normalizedPath)
}

function isUserClaudeInstruction(file: NormalizedFile): boolean {
  return file.normalizedPath.endsWith(`/${claudeRules.userInstructionPath}`)
}

function instructionType(file: NormalizedFile): 'main' | 'rule' | 'included' {
  if (isUserClaudeInstruction(file)) return 'main'
  if (instructionRulePattern.test(file.normalizedPath)) return 'rule'
  return 'included'
}

function compareScanResources(left: ScanResource, right: ScanResource): number {
  if (left.kind === 'instruction' && right.kind === 'instruction') {
    const typeOrder = { main: 0, rule: 1, included: 2 } as const
    const typeDifference = typeOrder[left.type] - typeOrder[right.type]
    if (typeDifference !== 0) return typeDifference
  }

  return left.name.localeCompare(right.name)
}

function userHomeFromInstructionFiles(files: NormalizedFile[]): string | null {
  const rootInstruction = files.find(isUserClaudeInstruction)
  if (!rootInstruction) return null

  const path = normalizeAbsolutePath(rootInstruction.sourcePath)
  const suffix = `/${claudeRules.userInstructionPath}`
  return path.endsWith(suffix) ? path.slice(0, -suffix.length) : null
}

function userHomeFromPluginFiles(files: NormalizedFile[]): string | null {
  const configurationFile = files.find((file) => (
    file.normalizedPath.endsWith(`/${claudeRules.pluginConfigPath}`)
    || file.normalizedPath.endsWith(`/${claudeRules.pluginRegistryPath}`)
  ))
  if (!configurationFile) return null

  const path = normalizeAbsolutePath(configurationFile.sourcePath)
  const marker = `/${claudeRules.scanRoot}/`
  const markerIndex = path.indexOf(marker)
  return markerIndex > 0 ? path.slice(0, markerIndex) : null
}

function installedUserPlugins(files: NormalizedFile[]): InstalledUserPlugin[] {
  const installedPluginsFile = files.find((file) => file.normalizedPath.endsWith(`/${claudeRules.pluginRegistryPath}`))
  const plugins = getObject(safeJson(installedPluginsFile?.content)?.plugins)
  if (!plugins) return []

  const installedPlugins: InstalledUserPlugin[] = []
  const seen = new Set<string>()
  for (const [identifier, records] of Object.entries(plugins)) {
    const identity = pluginIdentity(identifier)
    for (const record of getArray(records)) {
      const entry = getObject(record)
      const installPath = getString(entry?.installPath)
      const scope = getString(entry?.scope)
      if (!installPath || scope !== 'user') continue

      const key = `${identifier}:${scope}:${installPath}`
      if (seen.has(key)) continue
      seen.add(key)
      installedPlugins.push({
        identifier,
        installPath,
        marketplace: identity.marketplace,
        name: identity.name,
        scope,
        version: getString(entry?.version),
      })
    }
  }

  return installedPlugins.sort((first, second) => first.identifier.localeCompare(second.identifier))
}

function pluginSkillCount(files: NormalizedFile[], pluginPath: string): number {
  return new Set(files.flatMap((file) => {
    const relativePath = pluginRelativePath(file, pluginPath)
    if (/^skills\/[^/]+\/SKILL\.md$/u.test(relativePath)) return [dirname(relativePath)]
    if (/^commands\/.+\.md$/u.test(relativePath)) return [relativePath]
    return []
  })).size
}

function hasPluginComponent(files: NormalizedFile[], pluginPath: string): boolean {
  return files.some((file) => {
    const relativePath = pluginRelativePath(file, pluginPath)
    return relativePath === 'SKILL.md'
      || /^skills\/[^/]+\/SKILL\.md$/u.test(relativePath)
      || /^commands\/.+\.md$/u.test(relativePath)
      || /^agents\/[^/]+\.md$/u.test(relativePath)
      || relativePath === 'hooks/hooks.json'
      || relativePath === claudeRules.projectMcpPath
      || relativePath === '.lsp.json'
      || /^monitors\/monitors\.json$/u.test(relativePath)
      || /^output-styles\/.+\.md$/u.test(relativePath)
      || /^themes\/.+/u.test(relativePath)
      || /^bin\/.+/u.test(relativePath)
  })
}

function pluginAgentCount(files: NormalizedFile[], pluginPath: string): number {
  return files.filter((file) => /^agents\/[^/]+\.md$/u.test(pluginRelativePath(file, pluginPath))).length
}

function pluginMcpServerCount(files: NormalizedFile[], manifest: Record<string, unknown> | null): number {
  const fileServerCount = files
    .filter((file) => file.normalizedPath.endsWith('/.mcp.json'))
    .reduce((total, file) => total + Object.keys(getObject(safeJson(file.content)?.mcpServers) ?? {}).length, 0)
  return fileServerCount + Object.keys(getObject(manifest?.mcpServers) ?? {}).length
}

function pluginHookCount(files: NormalizedFile[], pluginPath: string, manifest: Record<string, unknown> | null): number {
  const hookConfigPath = `${pluginPath}/hooks/hooks.json`
  const hookConfig = files.find((file) => file.normalizedPath === hookConfigPath)
  const hooksByEvent = getObject(safeJson(hookConfig?.content)?.hooks)
  return hookHandlerCount(hooksByEvent) + hookHandlerCount(getObject(manifest?.hooks))
}

function hookHandlerCount(hooksByEvent: Record<string, unknown> | null): number {
  if (!hooksByEvent) return 0

  return Object.values(hooksByEvent).reduce<number>((total, matchers) => {
    if (!Array.isArray(matchers)) return total

    return total + matchers.reduce<number>((matcherTotal, matcher) => {
      const handlers = getObject(matcher)?.hooks
      return matcherTotal + (Array.isArray(handlers) ? handlers.length : 0)
    }, 0)
  }, 0)
}

function pluginRelativePath(file: NormalizedFile, pluginPath: string): string {
  const normalizedPluginPath = normalizeAbsolutePath(pluginPath)
  const normalizedFilePath = normalizeAbsolutePath(file.sourcePath)
  return normalizedFilePath.startsWith(`${normalizedPluginPath}/`)
    ? normalizedFilePath.slice(normalizedPluginPath.length + 1)
    : ''
}

function pluginIdentity(identifier: string): { marketplace: string; name: string } {
  const separator = identifier.lastIndexOf('@')
  return separator > 0
    ? { marketplace: identifier.slice(separator + 1), name: identifier.slice(0, separator) }
    : { marketplace: 'unknown', name: identifier }
}

function collectClaudeMdImportPaths(files: NormalizedFile[], userHome: string): string[] {
  const importedPaths = new Set<string>()

  for (const claudeMd of files.filter(isUserClaudeInstruction)) {
    for (const reference of instructionImportReferences(claudeMd.content)) {
      const importedPath = resolveInstructionImportPath(reference, claudeMd.sourcePath, userHome)
      if (!importedPath) continue
      importedPaths.add(importedPath)
    }
  }

  return [...importedPaths].sort()
}

function instructionImportReferences(content: string | null): string[] {
  if (!content) return []

  const references = new Set<string>()
  const expression = /@((?:~[\\/]|[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])?[^\s`"'<>]+)/gu
  for (const match of content.matchAll(expression)) {
    const reference = match[1].replace(/[),;:\]}]+$/u, '')
    if (reference) references.add(reference)
  }
  return [...references]
}

function resolveInstructionImportPath(reference: string, sourcePath: string, userHome: string): string | null {
  const normalizedHome = normalizeAbsolutePath(userHome)
  const expandedReference = reference.startsWith('~/') || reference.startsWith('~\\')
    ? joinPath(normalizedHome, reference.slice(2))
    : isAbsolutePath(reference)
      ? reference
      : joinPath(dirname(normalizePath(sourcePath)), reference)
  const resolvedPath = normalizeAbsolutePath(expandedReference)

  return resolvedPath
}

function relativePathFromClaudeCache(path: string, userHome: string): string | null {
  const normalizedPath = normalizeAbsolutePath(path)
  const normalizedHome = normalizeAbsolutePath(userHome)
  const cacheDirectory = joinPath(normalizedHome, claudeRules.pluginRoots[0])
  if (!isPathAtOrBelow(normalizedPath, cacheDirectory)) return null

  const relativePath = normalizedPath.slice(normalizedHome.length).replace(/^\/+/, '')
  return relativePath || null
}

function isPathAtOrBelow(path: string, parentPath: string): boolean {
  const normalizedPath = normalizeAbsolutePath(path)
  const normalizedParentPath = normalizeAbsolutePath(parentPath)
  const isWindowsPath = /^[A-Za-z]:\//u.test(normalizedParentPath)
  const comparablePath = isWindowsPath ? normalizedPath.toLowerCase() : normalizedPath
  const comparableParentPath = isWindowsPath ? normalizedParentPath.toLowerCase() : normalizedParentPath
  return comparablePath === comparableParentPath || comparablePath.startsWith(`${comparableParentPath}/`)
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(path)
}

function joinPath(basePath: string, childPath: string): string {
  return `${basePath.replace(/[\\/]+$/u, '')}/${childPath}`
}

function normalizeAbsolutePath(path: string): string {
  const normalizedPath = normalizePath(path)
  const windowsRoot = normalizedPath.match(/^[A-Za-z]:\//u)?.[0]
  const root = windowsRoot ?? (normalizedPath.startsWith('/') ? '/' : '')
  const segments = normalizedPath.slice(root.length).split('/')
  const normalizedSegments: string[] = []

  for (const segment of segments) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      normalizedSegments.pop()
      continue
    }
    normalizedSegments.push(segment)
  }

  return `${root}${normalizedSegments.join('/')}`
}

function dirname(path: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return separator < 0 ? path : path.slice(0, separator)
}

function basename(path: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return separator < 0 ? path : path.slice(separator + 1)
}

function byteLength(value: string): number {
  return textEncoder.encode(value).byteLength
}

function estimateTokens(value: string | null): number { return estimateTokensFromBytes(byteLength(value ?? '')) }



function safeJson(content: string | null | undefined): Record<string, unknown> {
  if (!content) return {}
  try {
    return getObject(JSON.parse(content)) ?? {}
  } catch {
    return {}
  }
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function getString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function getObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function enabledValue(identifier: string, enabledPlugins: Record<string, unknown>): boolean {
  return enabledPlugins[identifier] === true
}
