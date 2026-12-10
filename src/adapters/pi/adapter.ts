import { userSettingsPath, readAgentSettings, changeAgentSetting } from './agent-settings'
import { pluginChildren } from './plugin-children'
import { userPath, packagePath } from './paths'
export { userPath, packagePath } from './paths'
import { validatePluginAvailability } from './plugin-validation'
import { mcpDocument } from './mcp'
import { parseSession, sessionResumeCommand, projectHistoryRequest, interpretProjectHistory } from './project-session'
import type { AgentAdapter } from '../../application/ports/agent-adapter'
import type { NativeScanRequest, NativeScanResult } from '../../contracts/native-scan'
import type { ScanReport, ScanResource, ScanResourceKind } from '../../contracts/scan-result'
import type { BackupPlanEntry } from '../../contracts/backup'
import type { NativePrepareInstructionOrganizeResult } from '../../contracts/instruction-organize'
import type { NativePrepareSkillOrganizeResult, SkillConflictDecision, SkillSourceMode } from '../../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult, ResourceConflictDecision } from '../../contracts/resource-organize'
import { piRules } from '../agent-rules'
import { presetSupportsAgent } from '../../domain/preset-scope'
import { estimateTokensFromBytes } from '../../domain/token-estimate'
import { skillDescription } from '../skill-metadata'
import { existingProjectResources } from '../project-existing'
import { discoverProjectImports } from '../project-auto-import'
import { projectClearWrites } from '../project-clear'
import { apiConfiguration } from './api-config'
import { discovery, parseDiscoveryVersion } from './discovery'
import { instructionTypes } from './instruction-types'
import { projectPlugins, toggleProjectPlugin, removeProjectPlugins, managedProjectPluginIdentifiers, document, packages, packageSource, packageEnabled, packageControllable, object, extensionEntries, extensionSource, canonicalSource } from './project-plugin'
import { configurationModifiedResources, configurationResourcePaths, createProjectPlan } from './project-plan'
import { resourceSourceReferences, resolveResourceSources, createResourceWrites, pluginLibraryResourceId } from './resource-plan'

const normalize = (path: string) => path.replaceAll('\\', '/')
const basename = (path: string) => normalize(path).split('/').pop() ?? path
const parent = (path: string) => normalize(path).slice(0, normalize(path).lastIndexOf('/'))
function json(text: string | null): Record<string, unknown> { return text ? object(JSON.parse(text)) : {} }
export class PiAdapter implements AgentAdapter {
  pluginLibraryResourceId = pluginLibraryResourceId
  validatePluginAvailability = validatePluginAvailability
  readonly userSettingsPath = userSettingsPath
  readAgentSettings = readAgentSettings
  changeAgentSetting = changeAgentSetting
  readonly agentId = 'pi' as const
  readonly supportStatus = 'supported' as const
  readonly apiConfiguration = apiConfiguration
  readonly projectHistoryRequest = projectHistoryRequest
  interpretProjectHistory = interpretProjectHistory
  parseSession = parseSession
  sessionResumeCommand = sessionResumeCommand
  readonly sessionDeleteSupported = true
  readonly discovery = discovery
  parseDiscoveryVersion = parseDiscoveryVersion
  readonly latestVersionSource = { kind: 'npmDistTag', packageName: '@earendil-works/pi-coding-agent', tag: 'latest' } as const
  readonly instructionTypes = instructionTypes
  readonly userInstructionPath = piRules.userInstructionPath
  readonly projectInstructionPath = piRules.projectInstructionPath
  readonly pluginConfigurationPath = piRules.pluginConfigPath
  readonly projectPluginConfigurationPath = piRules.projectPluginConfigPath
  readonly userImportPaths = { skillRoot: piRules.skillRoot, mcpPaths: [piRules.userMcpPath] }
  readonly projectImportPaths = { skillRoot: piRules.projectSkillRoot, mcpPaths: [piRules.projectMcpPath] }
  projectPlugins = projectPlugins
  pluginChildren = pluginChildren
  toggleProjectPlugin = toggleProjectPlugin
  managedProjectPluginIdentifiers = managedProjectPluginIdentifiers
  configurationModifiedResources = configurationModifiedResources
  configurationResourcePaths = configurationResourcePaths
  createProjectPlan = createProjectPlan
  resourceSourceReferences = resourceSourceReferences
  resolveResourceSources = resolveResourceSources
  editMcp(text: string, name: string, value: Record<string, unknown>) { const document = JSON.parse(text); (document.mcpServers as Record<string, unknown>)[name] = value; return JSON.stringify(document, null, 2) + '\n' }
  previewMcp(text: string, name: string) { return object(json(text).mcpServers)[name] }
  existingProjectResources(inspection: import('../../contracts/project-existing').ProjectResourceInspection, scope: import('../../contracts/project-write').ConfigurationScope = 'project') { return existingProjectResources(inspection, scope === 'user' ? [piRules.skillRoot] : [piRules.projectSkillRoot, ...piRules.projectCompatibleSkillRoots], scope === 'user' ? piRules.userMcpPath : piRules.projectMcpPath, 'mcpServers', mcpDocument) }
  discoverProjectImports(scan: import('../../contracts/project-auto-import').AutoImportScan) { return discoverProjectImports(scan, 'mcpServers', mcpDocument) }
  createProjectClearWrites(check: import('../../contracts/project-write').ProjectClearCheck) { return [...projectClearWrites({ ...check, outputs: check.outputs.filter(output => output.path !== piRules.projectPluginConfigPath) }, piRules, JSON.parse, value => JSON.stringify(value, null, 2) + '\n'), ...check.outputs.flatMap(output => { const file = check.files.find(file => file.path === output.path); return output.path === piRules.projectPluginConfigPath && !output.hash && file?.hash && (output.ownedKeys.length || output.entries?.length) ? [{ path: file.path, expectedHash: file.hash, bytes: removeProjectPlugins(file, [...output.ownedKeys, ...(output.entries ?? []).map(entry => entry.keyPath[1])]).bytes! }] : [] })] }
  supportsLibraryResource(resource: import('../../contracts/library').LibraryResource): boolean { return resource.kind === 'preset' ? Boolean(resource.preset && presetSupportsAgent(resource.preset, this.agentId)) : resource.kind !== 'plugin' || resource.id.startsWith('plugin/pi/') }
  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest {
    return { agentId: this.agentId, relativePaths: { instruction: piRules.instructionFiles, skill: [piRules.skillRoot], mcp: [piRules.userMcpPath], plugin: [piRules.pluginConfigPath] }[kind] }
  }
  createFollowUpUserScanRequest(kind: ScanResourceKind, result: NativeScanResult, purpose?: 'discovery'): NativeScanRequest | null {
    if (kind !== 'plugin') return null
    const settings = result.files.find(file => userPath(file.sourcePath) === piRules.pluginConfigPath)
    const config = json(settings?.content ?? null)
    if (purpose === 'discovery') {
      const paths = [
        ...packages(config).map(packageSource).map(packagePath).filter((path): path is string => path !== null).map(path => /\.[cm]?[jt]s$/u.test(path) ? path : `${path}/package.json`),
        ...extensionEntries(config).map(extensionSource).filter(path => !path.startsWith('builtin:')).map(packagePath).filter((path): path is string => path !== null && !/[*?\[\]{}]/u.test(path)),
      ]
      return paths.length ? { agentId: this.agentId, relativePaths: [...new Set(paths)] } : null
    }
    const paths = [...packages(config).map(packageSource), ...extensionEntries(config).map(extensionSource).filter(path => !path.startsWith('builtin:'))].map(packagePath).filter((path): path is string => path !== null)
    return paths.length ? { agentId: this.agentId, relativePaths: [...new Set(paths)] } : null
  }
  createNewInstructionTargets() { return [{ agentId: this.agentId, fileName: 'AGENTS.md', originalPath: piRules.userInstructionPath }] }
  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport {
    const files = result.files.map(file => ({ ...file, path: userPath(file.sourcePath) }))
    let resources: ScanResource[] = []
    const skippedPaths = [...result.skippedPaths]
    if (kind === 'instruction') {
      // 同目录只加载首个上下文文件；SYSTEM 与 APPEND_SYSTEM 独立加载。 / Only the first context file loads; system files load independently.
      const primary = piRules.instructionFiles.slice(0, 5).find(path => files.some(file => file.path === path))
      resources = files.filter(file => file.path === primary || ['.pi/agent/SYSTEM.md', '.pi/agent/APPEND_SYSTEM.md'].includes(file.path ?? '')).map(file => ({ kind: 'instruction', id: `instruction:${file.sourcePath}`, name: basename(file.sourcePath), sourcePath: file.sourcePath, resolvedPath: file.resolvedPath, type: file.path === primary ? 'main' : 'rule', importOrigin: null, fullLoadBytes: file.sizeBytes, fullLoadTokens: estimateTokensFromBytes(file.sizeBytes) }))
    }
    if (kind === 'skill') {
      resources = files.filter(file => /^\.pi\/agent\/skills\/[^/]+\/SKILL\.md$/u.test(file.path ?? '')).map(file => {
        const name = basename(parent(file.sourcePath)), description = skillDescription(file.content), preload = new TextEncoder().encode(`${name}\n${description ?? ''}`).length
        const extras = files.filter(extra => extra.sourcePath.startsWith(parent(file.sourcePath) + '/') && extra !== file)
        return { kind: 'skill', id: `skill:${file.sourcePath}`, name, description, sourcePath: parent(file.sourcePath), resolvedPath: parent(file.resolvedPath), fullLoadBytes: file.sizeBytes, fullLoadTokens: estimateTokensFromBytes(file.sizeBytes), preloadBytes: preload, preloadTokens: estimateTokensFromBytes(preload), extraFileBytes: extras.reduce((n, item) => n + item.sizeBytes, 0), extraFileCount: extras.length }
      })
    }
    if (kind === 'mcp') {
      const file = files.find(file => file.path === piRules.userMcpPath)
      if (file) resources = Object.entries(object(json(file.content).mcpServers ?? {})).flatMap(([name, value]) => {
        const entry = object(value)
        return [{ kind: 'mcp' as const, id: `mcp:${name}`, name, description: typeof entry.description === 'string' ? entry.description : null, sourcePath: file.sourcePath, resolvedPath: file.resolvedPath, transport: typeof entry.command === 'string' ? 'stdio' as const : typeof entry.url === 'string' ? 'streamableHttp' as const : 'unknown' as const }]
      })
    }
    if (kind === 'plugin') {
      const settings = files.find(file => file.path === piRules.pluginConfigPath)
      const root = settings ? normalize(settings.sourcePath).slice(0, -piRules.pluginConfigPath.length) : ''
      const config = json(settings?.content ?? null)
      resources = packages(config).filter(entry => {
        const path = packagePath(packageSource(entry))
        const supported = packageControllable(entry) && path !== null && piRules.pluginRoots.some(root => path.startsWith(root + '/'))
        if (!supported) skippedPaths.push(packageSource(entry))
        return supported
      }).map(entry => {
        const source = packageSource(entry), path = packagePath(source)
        const manifest = files.find(file => file.path === `${path}/package.json`), meta = json(manifest?.content ?? null)
        return { kind: 'plugin', id: `plugin:${canonicalSource(source)}`, name: (typeof meta.name === 'string' ? meta.name : basename(source.replace(/^npm:/u, ''))).replaceAll('/', '-'), description: typeof meta.description === 'string' ? meta.description : null, sourcePath: path ? root + path : source, resolvedPath: manifest ? parent(manifest.resolvedPath) : path ? root + path : source, enabled: packageEnabled(entry), marketplace: source.startsWith('npm:') ? 'npm' : 'local', scope: 'user', version: typeof meta.version === 'string' ? meta.version : null, skillCount: files.filter(file => file.path?.startsWith(`${path}/`) && file.path.endsWith('/SKILL.md')).length, agentCount: 0, mcpCount: 0, hookFileCount: 0 }
      })
      resources.push(...extensionEntries(config).filter(entry => {
        const source = extensionSource(entry), path = packagePath(source)
        if (source.startsWith('builtin:')) return false
        const supported = path !== null && !/[*?\[\]{}]/u.test(source) && piRules.pluginRoots.some(root => path.startsWith(root + '/'))
        if (!supported) skippedPaths.push(source)
        return supported
      }).map(entry => {
        const source = extensionSource(entry), path = packagePath(source), file = files.find(file => file.path === path)
        return { kind: 'plugin' as const, id: `plugin:extension:${canonicalSource(source)}`, name: basename(source), sourcePath: path ? root + path : source, resolvedPath: file?.resolvedPath ?? (path ? root + path : source), enabled: !entry.startsWith('-'), description: null, marketplace: 'local', scope: 'user', version: null, skillCount: 0, agentCount: 0, mcpCount: 0, hookFileCount: 0 }
      }))
    }
    return { agentId: this.agentId, rootAvailable: result.rootAvailable, resources, skippedPaths, symlinkPaths: result.symlinkPaths }
  }
  createUserBackupPlan(report: ScanReport, kinds: readonly ScanResourceKind[], skillPaths?: readonly string[], instructionPaths?: readonly string[]) {
    const entries: BackupPlanEntry[] = []
    for (const resource of report.resources) {
      const path = userPath(resource.sourcePath)
      if (!path) continue
      if (resource.kind === 'instruction' && (instructionPaths ? instructionPaths.includes(path) : kinds.includes('instruction')) && resource.fullLoadBytes > 0) entries.push({ originalPath: path, modules: ['instruction'], plannedOperation: 'remove' })
      if (resource.kind === 'skill' && (skillPaths ? skillPaths.includes(path) : kinds.includes('skill'))) entries.push({ originalPath: path, modules: ['skill'], plannedOperation: report.symlinkPaths?.includes(resource.sourcePath) ? 'remove' : 'move', ...(report.symlinkPaths?.includes(resource.sourcePath) ? { expectedEntryType: 'symlink' as const } : {}) })
    }
    for (const [kind, path] of [['mcp', piRules.userMcpPath], ['plugin', piRules.pluginConfigPath]] as const) if (kinds.includes(kind) && report.resources.some(resource => resource.kind === kind)) entries.push({ originalPath: path, modules: [kind], plannedOperation: 'modify' })
    return { agentId: this.agentId, entries }
  }
  createInstructionOrganizePreparationRequest(report: ScanReport) { return { agentId: this.agentId, sources: report.resources.flatMap(resource => resource.kind === 'instruction' && resource.fullLoadBytes > 0 && userPath(resource.sourcePath) ? [{ originalPath: userPath(resource.sourcePath)!, sourceType: resource.type, moduleFileName: `pi-${resource.type}-${resource.name}`, removeSource: true, note: '初始化时从 Pi 导入 / Imported from Pi during initialization' }] : []) } }
  createInstructionOrganizeRequest(report: ScanReport, backupId: string, prepared: NativePrepareInstructionOrganizeResult) { return { ...this.createInstructionOrganizePreparationRequest(report), backupId, candidates: prepared.candidates } }
  createSkillOrganizeCandidates(report: ScanReport, sourceMode: SkillSourceMode = 'move') { return { candidates: report.resources.flatMap(resource => {
    if (resource.kind !== 'skill' || !userPath(resource.sourcePath)) return []
    const link = report.symlinkPaths?.includes(resource.sourcePath)
    return [{ agentId: this.agentId, originalPath: userPath(resource.sourcePath)!, expectedEntryType: link ? 'symlink' as const : 'directory' as const, sourceMode: link ? 'copy' as const : sourceMode, removeSource: sourceMode === 'move' }]
  }) } }
  createSkillOrganizeRequest(prepared: NativePrepareSkillOrganizeResult, backupId: string, decisions: readonly SkillConflictDecision[]) { return { candidates: prepared.candidates, backupId, decisions: [...decisions], nativeWrites: [] } }
  createResourceOrganizePreparationRequest(report: ScanReport, kinds: readonly ScanResourceKind[]) { return { mcps: kinds.includes('mcp') ? report.resources.flatMap(resource => resource.kind === 'mcp' ? [{ agentId: this.agentId, name: resource.name, originalPath: piRules.userMcpPath }] : []) : [], plugins: kinds.includes('plugin') ? report.resources.flatMap(resource => resource.kind === 'plugin' && userPath(resource.sourcePath) ? [{ agentId: this.agentId, name: resource.name, identifier: resource.id.slice(7), originalPath: userPath(resource.sourcePath)!, settingsPath: piRules.pluginConfigPath }] : []) : [] } }
  createResourceOrganizeRequest(_report: ScanReport, _kinds: readonly ScanResourceKind[], backupId: string, prepared: NativePrepareResourceOrganizeResult, decisions: readonly ResourceConflictDecision[]) { return { mcps: prepared.mcps, plugins: prepared.plugins, nativeWrites: createResourceWrites(prepared), backupId, decisions: [...decisions], prepared } }
}
