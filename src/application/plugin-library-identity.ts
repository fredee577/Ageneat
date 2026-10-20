import type { LibraryCatalog } from '../contracts/library'
import type { PluginSource } from '../contracts/plugin-files'
import type { AgentId } from '../domain/agent'
import type { GatewayResult } from './ports/native-gateway'

export type ReadPluginSource = (id: string, path: string) => Promise<GatewayResult<PluginSource>>

// 配置与 Preset 共用完整标识；读取失败不可伪装成未匹配。 / Share full identities across configuration and presets; never hide read failures as mismatches.
export async function resolvePluginLibraryIdentity(catalog: LibraryCatalog, agentId: AgentId, read: ReadPluginSource): Promise<GatewayResult<LibraryCatalog>> {
  const resources = []
  for (const resource of catalog.resources) {
    if (resource.kind !== 'plugin' || resource.access === 'readOnly') { resources.push(resource); continue }
    const result = await read(resource.id, resource.path)
    if (!result.ok) return result
    if (result.value.agentId !== agentId || !result.value.identifier.trim()) return { ok: false, error: { code: 'invalidRequest', params: {} } }
    resources.push({ ...resource, pluginIdentifier: result.value.identifier })
  }
  return { ok: true, value: { ...catalog, resources } }
}
