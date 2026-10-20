import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { ScanPlugin } from '../contracts/scan-result'
import type { PluginFiles } from '../contracts/plugin-files'
import { scanUserResourceStage } from './resource-scan'

export async function loadPluginFiles(id: string, path: string, adapters: AdapterRegistry, gateway: NativeGateway): Promise<GatewayResult<PluginFiles | null>> {
  try {
    const source = await gateway.readPluginSource!(id, path)
    if (!source.ok) return source
    const { agentId, identifier } = source.value
    const report = await scanUserResourceStage(agentId, 'plugin', adapters, gateway)
    if (!report.ok) return report
    // 当前安装记录由 Adapter 解析，不使用入库时记录的旧路径。 / Resolve current installations through the adapter, never the stale import path.
    const matches = report.value.resources.filter((item): item is ScanPlugin => item.kind === 'plugin' && item.id === `plugin:${identifier}`)
    if (matches.length !== 1) return { ok: true, value: null }
    const plugin = matches[0]
    const tree = await gateway.readNativePluginTree!(agentId, plugin.resolvedPath)
    if (!tree.ok) return tree
    // 复用 Adapter 扫描口径，Hook 按配置的执行动作计数。 / Reuse adapter metrics; hooks count configured handlers.
    const components = [
      { label: 'Skill', count: plugin.skillCount },
      { label: 'MCP', count: plugin.mcpCount },
      { label: 'Subagent', count: plugin.agentCount },
      { label: 'Hook', count: plugin.hookFileCount },
    ].filter(component => component.count > 0)
    return { ok: true, value: { ...tree.value, components } }
  } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
}
