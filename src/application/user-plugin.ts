import { managesResource } from './agent-capabilities'
import type { ResourcePolicies } from '../contracts/resource-policy'
import { emptyResourcePolicies, isReadOnlyNativeResource } from './resource-policy'
import type { MissingUserPlugin, AddMissingUserPluginsRequest } from '../contracts/missing-user-plugins'
import type { AgentId } from '../domain/agent'
import type { ProjectFile } from '../contracts/project-write'
import type { ProjectPlugin, ProjectPluginWrite } from '../contracts/project-plugin'
import type { PluginValidationItem, PluginValidationResult } from '../contracts/plugin-validation'
import type { NativeScanRequest, NativeScanResult } from '../contracts/native-scan'
import type { GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'

export interface UserPluginConfiguration { home: string; configRoot: string; file: ProjectFile }
export interface UserPlugin extends ProjectPlugin { readOnly?: boolean; validation: PluginValidationItem }
export interface UserPluginOverview { missingPlugins?: MissingUserPlugin[]; promptPlugins?: MissingUserPlugin[]; plugins: UserPlugin[]; issues: PluginValidationResult['issues']; incomplete: boolean }
export interface UserPluginGateway {
  addMissingUserPlugins?(request: AddMissingUserPluginsRequest): Promise<GatewayResult<void>>
  readUserPluginPromptDismissed?(agentId: AgentId): Promise<GatewayResult<boolean>>
  dismissUserPluginPrompt?(agentId: AgentId): Promise<GatewayResult<void>>
  readUserPluginConfiguration?(agentId: AgentId): Promise<GatewayResult<UserPluginConfiguration>>
  writeUserPlugin?(request: ProjectPluginWrite): Promise<GatewayResult<void>>
  scanUserResources(request: NativeScanRequest): Promise<GatewayResult<NativeScanResult>>
}
export interface UserPluginUpdate { identifier: string; enabled: boolean; hash: string }
export interface UserPluginServices {
  subscribePluginAutoImport?(listener: (state: import('./user-plugin-auto-import').PluginAutoImportState) => void): () => void
  addMissingUserPlugins?(identifiers: string[]): Promise<GatewayResult<UserPluginOverview>>
  dismissMissingUserPlugins?(identifiers: string[], forever: boolean): Promise<GatewayResult<void>>
  loadUserPlugins(): Promise<GatewayResult<UserPluginOverview>>
  setUserPluginEnabled(plugin: UserPlugin, enabled: boolean): Promise<GatewayResult<UserPluginUpdate>>
}
const failure = (code: 'unsupported' | 'operationFailed' | 'preconditionFailed'): GatewayResult<never> => ({ ok: false, error: { code, params: {} } })

// 会话内跳过跨页面保留，永久选择由本机设置保存。 / Session skips survive navigation; permanent dismissal uses native settings.
const skippedPrompts = new WeakMap<UserPluginGateway, Map<AgentId, Set<string>>>()
export function createUserPluginServices(agentId: AgentId, adapters: AdapterRegistry, gateway: UserPluginGateway, policies: ResourcePolicies = emptyResourcePolicies, onDiscovery?: (report: import('../contracts/scan-result').ScanReport, overview: UserPluginOverview) => void): UserPluginServices {
  const adapter = adapters.get(agentId)
  let skippedByAgent = skippedPrompts.get(gateway)
  if (!skippedByAgent) { skippedByAgent = new Map(); skippedPrompts.set(gateway, skippedByAgent) }
  let skipped = skippedByAgent.get(agentId)
  if (!skipped) { skipped = new Set(); skippedByAgent.set(agentId, skipped) }
  const batchKey = (identifiers: string[]) => JSON.stringify([...new Set(identifiers)].sort())
  const inspectUserPlugins = async (): Promise<GatewayResult<{ overview: UserPluginOverview; file: ProjectFile }>> => {
    try {
      if (!managesResource(adapters, agentId, 'user', 'plugin') || !gateway.readUserPluginConfiguration || !adapter?.projectPlugins || !adapter.validatePluginAvailability) return failure('unsupported')
      const snapshot = await gateway.readUserPluginConfiguration(agentId)
      if (!snapshot.ok) return snapshot
      const { home, configRoot, file } = snapshot.value
      const plugins = adapter.projectPlugins([file], { home }).map(plugin => ({ ...plugin, readOnly: isReadOnlyNativeResource(agentId, 'plugin', plugin.identifier, policies) }))
      if (!plugins.length && !adapter.missingUserPlugins) return { ok: true, value: { overview: { plugins: [], issues: [], incomplete: false }, file } }
      const request = adapter.createUserScanRequest('plugin')
      const first = await gateway.scanUserResources(request)
      if (!first.ok) return first
      const followUp = adapter.createFollowUpUserScanRequest?.('plugin', first.value, 'discovery')
      const second = followUp ? await gateway.scanUserResources(followUp) : null
      if (second && !second.ok) return second
      const scans = [first.value, ...(second?.ok ? [second.value] : [])]
      const scan: NativeScanResult = {
        rootAvailable: scans.every(item => item.rootAvailable),
        files: [...new Map(scans.flatMap(item => item.files).map(file => [file.sourcePath, file])).values()],
        skippedPaths: scans.flatMap(item => item.skippedPaths),
        danglingLinks: scans.flatMap(item => item.danglingLinks ?? []),
      }
      // 使用同一配置快照校验和展示；写入前仍重新读取。 / Validate and display one snapshot; reread before writing.
      const configPath = `${home.replace(/\\/gu, '/')}/${file.path}`
      scan.files = scan.files.filter(item => item.sourcePath.replace(/\\/gu, '/') !== configPath)
      if (file.bytes !== null) scan.files.push({ sourcePath: configPath, resolvedPath: configPath, content: new TextDecoder().decode(new Uint8Array(file.bytes)), sizeBytes: file.bytes.length })
      const inspectedPaths = [request, ...(followUp ? [followUp] : [])].flatMap(item => [...item.relativePaths.map(path => `${home}/${path}`), ...(item.exactFilePaths ?? [])])
      const validation = adapter.validatePluginAvailability({ scope: 'user', configRoot, identifiers: adapter.missingUserPlugins ? undefined : plugins.map(plugin => plugin.identifier), inspectedPaths, scan })
      const latest = await gateway.readUserPluginConfiguration(agentId)
      if (!latest.ok) return latest
      if (latest.value.file.hash !== file.hash) return failure('preconditionFailed')
      const overview: UserPluginOverview = { ...validation, missingPlugins: adapter.missingUserPlugins?.(validation).filter(plugin => !isReadOnlyNativeResource(agentId, 'plugin', plugin.identifier, policies)) ?? [], plugins: plugins.map(plugin => {
        const result = validation.plugins.find(item => item.identifier === plugin.identifier)
        if (!result) throw new Error('Missing validation result')
        return { ...plugin, validation: result }
      }) }
      if (onDiscovery) {
        try { onDiscovery(adapter.interpretUserScan('plugin', scan), overview) } catch { /* 自动发现不影响原有展示。 / Discovery cannot break the overview. */ }
      }
      return { ok: true, value: { file, overview } }
    } catch { return failure('operationFailed') }
  }
  const loadUserPlugins = async (): Promise<GatewayResult<UserPluginOverview>> => {
    const result = await inspectUserPlugins()
    if (!result.ok) return result
    const overview = result.value.overview
    const candidates = overview.missingPlugins ?? []
    if (!candidates.length || !gateway.readUserPluginPromptDismissed || skipped!.has(batchKey(candidates.map(item => item.identifier)))) return { ok: true, value: overview }
    try {
      const dismissed = await gateway.readUserPluginPromptDismissed(agentId)
      if (!dismissed.ok) return dismissed
      return { ok: true, value: { ...overview, promptPlugins: dismissed.value ? [] : candidates } }
    } catch { return failure('operationFailed') }
  }
  return {
    loadUserPlugins,
    ...(adapter?.missingUserPlugins && adapter.addMissingUserPlugins ? {
      async dismissMissingUserPlugins(identifiers: string[], forever: boolean): Promise<GatewayResult<void>> {
        try {
          if (forever) {
            if (!gateway.dismissUserPluginPrompt) return failure('unsupported')
            const saved = await gateway.dismissUserPluginPrompt(agentId)
            if (!saved.ok) return saved
          }
          skipped!.add(batchKey(identifiers))
          return { ok: true, value: undefined }
        } catch { return failure('operationFailed') }
      },
      async addMissingUserPlugins(identifiers: string[]): Promise<GatewayResult<UserPluginOverview>> {
        try {
          if (!gateway.addMissingUserPlugins || !identifiers.length) return failure('unsupported')
          const current = await inspectUserPlugins()
          if (!current.ok) return current
          const { overview, file } = current.value
          const missing = overview.missingPlugins ?? []
          const requested = [...new Set(identifiers)]
          // 已被外部配置的条目不覆盖，其余必须重新通过安装检查。 / Preserve externally configured entries; revalidate installations for the rest.
          const pending = requested.filter(id => !overview.plugins.some(plugin => plugin.identifier === id))
          if (pending.some(id => !missing.some(plugin => plugin.identifier === id))) return failure('preconditionFailed')
          if (pending.length) {
            const result = await gateway.addMissingUserPlugins({ agentId, identifiers: pending, expectedHash: file.hash, file: adapter.addMissingUserPlugins!(file, pending) })
            if (!result.ok) return result
          }
          return await loadUserPlugins()
        } catch { return failure('operationFailed') }
      },
    } : {}),
    async setUserPluginEnabled(plugin, enabled) {
      try {
        if (isReadOnlyNativeResource(agentId, 'plugin', plugin.identifier, policies)) return failure('preconditionFailed')
        if (!managesResource(adapters, agentId, 'user', 'plugin') || !gateway.readUserPluginConfiguration || !gateway.writeUserPlugin || !adapter?.toggleProjectPlugin) return failure('unsupported')
        if (!plugin.validation.passed) return failure('preconditionFailed')
        const snapshot = await gateway.readUserPluginConfiguration(agentId)
        if (!snapshot.ok) return snapshot
        if (snapshot.value.file.hash !== plugin.hash || snapshot.value.file.path !== plugin.filePath) return failure('preconditionFailed')
        // 开关只检查配置基准，安装可用性沿用最近一次完整验证。 / Switches check configuration freshness and reuse the latest installation validation.
        const file = adapter.toggleProjectPlugin(snapshot.value.file, plugin.identifier, enabled, { home: snapshot.value.home })
        const written = await gateway.writeUserPlugin({ path: '', agentId, identifier: plugin.identifier, enabled, expectedHash: plugin.hash, file })
        if (!written.ok) return written
        const latest = await gateway.readUserPluginConfiguration(agentId)
        if (!latest.ok) return latest
        const saved = latest.value.file
        if (!saved.hash || saved.path !== file.path || !saved.bytes || !file.bytes || saved.bytes.length !== file.bytes.length || saved.bytes.some((byte, index) => byte !== file.bytes![index])) return failure('preconditionFailed')
        return { ok: true, value: { identifier: plugin.identifier, enabled, hash: saved.hash } }
      } catch { return failure('operationFailed') }
    },
  }
}

export function applyUserPluginUpdate(overview: UserPluginOverview, update: UserPluginUpdate): UserPluginOverview {
  // 同一配置文件的所有行共享新基准，避免下一次操作误判为外部修改。 / All rows share the new file baseline for subsequent switches.
  return { ...overview, plugins: overview.plugins.map(plugin => ({
    ...plugin, hash: update.hash,
    ...(plugin.identifier === update.identifier ? {
      enabled: update.enabled,
      validation: { ...plugin.validation, configuration: { ...plugin.validation.configuration, status: update.enabled ? 'enabled' as const : 'disabled' as const } },
    } : {}),
  })) }
}
