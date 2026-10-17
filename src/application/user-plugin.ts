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
export interface UserPluginServices {
  loadUserPlugins(): Promise<GatewayResult<UserPluginOverview>>
  setUserPluginEnabled(plugin: UserPlugin, enabled: boolean): Promise<GatewayResult<void>>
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
        const current = await loadUserPlugins()
        if (!current.ok) return current
        const fresh = current.value.plugins.find(item => item.identifier === plugin.identifier)
        if (!fresh?.validation.passed || fresh.hash !== plugin.hash) return failure('preconditionFailed')
        const snapshot = await gateway.readUserPluginConfiguration(agentId)
        if (!snapshot.ok) return snapshot
        if (snapshot.value.file.hash !== fresh.hash) return failure('preconditionFailed')
        return await gateway.writeUserPlugin({ path: '', agentId, identifier: fresh.identifier, enabled, expectedHash: fresh.hash, file: adapter.toggleProjectPlugin(snapshot.value.file, fresh.identifier, enabled) })
      } catch { return failure('operationFailed') }
    },
  }
}
