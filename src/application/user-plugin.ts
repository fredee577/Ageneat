import type { AgentId } from '../domain/agent'
import type { ProjectFile } from '../contracts/project-write'
import type { ProjectPlugin, ProjectPluginWrite } from '../contracts/project-plugin'
import type { PluginValidationItem, PluginValidationResult } from '../contracts/plugin-validation'
import type { NativeScanRequest, NativeScanResult } from '../contracts/native-scan'
import type { GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'

export interface UserPluginConfiguration { home: string; configRoot: string; file: ProjectFile }
export interface UserPlugin extends ProjectPlugin { validation: PluginValidationItem }
export interface UserPluginOverview { plugins: UserPlugin[]; issues: PluginValidationResult['issues']; incomplete: boolean }
export interface UserPluginGateway {
  readUserPluginConfiguration?(agentId: AgentId): Promise<GatewayResult<UserPluginConfiguration>>
  writeUserPlugin?(request: ProjectPluginWrite): Promise<GatewayResult<void>>
  scanUserResources(request: NativeScanRequest): Promise<GatewayResult<NativeScanResult>>
}
export interface UserPluginUpdate { identifier: string; enabled: boolean; hash: string }
export interface UserPluginServices {
  loadUserPlugins(): Promise<GatewayResult<UserPluginOverview>>
  setUserPluginEnabled(plugin: UserPlugin, enabled: boolean): Promise<GatewayResult<UserPluginUpdate>>
}
const failure = (code: 'unsupported' | 'operationFailed' | 'preconditionFailed'): GatewayResult<never> => ({ ok: false, error: { code, params: {} } })

export function createUserPluginServices(agentId: AgentId, adapters: AdapterRegistry, gateway: UserPluginGateway): UserPluginServices {
  const adapter = adapters.get(agentId)
  const loadUserPlugins = async (): Promise<GatewayResult<UserPluginOverview>> => {
    try {
      if (!gateway.readUserPluginConfiguration || !adapter?.projectPlugins || !adapter.validatePluginAvailability) return failure('unsupported')
      const snapshot = await gateway.readUserPluginConfiguration(agentId)
      if (!snapshot.ok) return snapshot
      const { home, configRoot, file } = snapshot.value
      const plugins = adapter.projectPlugins([file])
      if (!plugins.length) return { ok: true, value: { plugins: [], issues: [], incomplete: false } }
      const request = adapter.createUserScanRequest('plugin')
      const first = await gateway.scanUserResources(request)
      if (!first.ok) return first
      const followUp = adapter.createFollowUpUserScanRequest?.('plugin', first.value)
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
      const validation = adapter.validatePluginAvailability({ scope: 'user', configRoot, identifiers: plugins.map(plugin => plugin.identifier), inspectedPaths, scan })
      const latest = await gateway.readUserPluginConfiguration(agentId)
      if (!latest.ok) return latest
      if (latest.value.file.hash !== file.hash) return failure('preconditionFailed')
      return { ok: true, value: { ...validation, plugins: plugins.map(plugin => {
        const result = validation.plugins.find(item => item.identifier === plugin.identifier)
        if (!result) throw new Error('Missing validation result')
        return { ...plugin, validation: result }
      }) } }
    } catch { return failure('operationFailed') }
  }
  return {
    loadUserPlugins,
    async setUserPluginEnabled(plugin, enabled) {
      try {
        if (!gateway.readUserPluginConfiguration || !gateway.writeUserPlugin || !adapter?.toggleProjectPlugin) return failure('unsupported')
        if (!plugin.validation.passed) return failure('preconditionFailed')
        const snapshot = await gateway.readUserPluginConfiguration(agentId)
        if (!snapshot.ok) return snapshot
        if (snapshot.value.file.hash !== plugin.hash || snapshot.value.file.path !== plugin.filePath) return failure('preconditionFailed')
        // 开关只检查配置基准，安装可用性沿用最近一次完整验证。 / Switches check configuration freshness and reuse the latest installation validation.
        const file = adapter.toggleProjectPlugin(snapshot.value.file, plugin.identifier, enabled)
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
