import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'
import type { AgentApiSettings, AgentApiSlot, AgentApiAction, ConfirmAgentApiChange } from '../contracts/agent-api-settings'
import type { ApiConfigurationInput } from '../contracts/api-configuration'
import { findModel } from '../domain/providers/models'
import type { ApiKeySummary } from '../contracts/api-key-registry'

type Gateway = Required<Pick<NativeGateway, 'readLibraryUiState' | 'prepareAgentApiSettings' | 'readAgentApiSettings' | 'changeAgentApiSettings' | 'listApiKeys' | 'readApiKeyValue' | 'fetchApiModels'>> & Pick<NativeGateway, 'fetchNativeModelCatalog'>
const invalid = { ok: false, error: { code: 'invalidRequest', params: {} } } as const
export function createAgentApiSettings(adapters: AdapterRegistry, gateway: Gateway) {
  const adapter = (agentId: string) => adapters.get(agentId as AgentId)?.apiConfiguration
  const change = async (agentId: string, revision: string, action: AgentApiAction, confirm?: ConfirmAgentApiChange, projectPath?: string): Promise<GatewayResult<AgentApiSettings | null>> => {
    const preview = await gateway.prepareAgentApiSettings(agentId, revision, action, projectPath)
    if (!preview.ok) return preview
    if (preview.value.needsConfirmation && (!confirm || !await confirm(preview.value))) return { ok: true, value: null }
    return gateway.changeAgentApiSettings(agentId, revision, action, preview.value.token, projectPath)
  }
  return {
    supportsProject: (agentId: string) => adapter(agentId)?.supportedScopes.includes('project') ?? false,
    defaultDisplayName: (agentId: string, serviceId: string, modelId: string) => adapter(agentId)?.defaultDisplayName?.(serviceId, modelId) ?? modelId,
    catalogOptions(agentId: string, key: ApiKeySummary) {
      return (adapter(agentId)?.setup?.services[key.serviceId]?.catalogModels ?? []).map(id => ({
        id, effortLevels: findModel(key.providerId, id, key.serviceId)?.capabilityOptions?.reasoning?.effortLevels ?? [],
      }))
    },
    loadPins: () => gateway.readLibraryUiState(),
    setup: (agentId: string) => adapter(agentId)?.setup,
    async load(agentId: string, projectPath?: string): Promise<GatewayResult<{ settings: AgentApiSettings; keys: ApiKeySummary[] }>> {
      const [settings, keys] = await Promise.all([gateway.readAgentApiSettings(agentId, projectPath), gateway.listApiKeys()])
      if (!settings.ok) return settings
      if (!keys.ok) return keys
      return { ok: true, value: { settings: settings.value, keys: keys.value } }
    },
    eligible(agentId: string, key: ApiKeySummary, projectPath?: string) {
      try {
        const preset = adapter(agentId)?.setup?.services[key.serviceId]
        if (!preset) return false
        return Boolean(adapter(agentId)?.resolve({ model: preset.defaultModel || 'availability-check', roles: Object.fromEntries(Object.entries(preset.roles).map(([role, model]) => [role, model || 'availability-check'])), agentId, scope: projectPath ? 'project' : 'user', projectPath, resourceId: `apiKey/${key.recordId}`, serviceId: key.serviceId })) } catch { return false }
    },
    async apply(agentId: string, revision: string, input: ApiConfigurationInput, slotId?: string, displayNames: Record<string, string> = {}, confirm?: ConfirmAgentApiChange, onCatalogStatus?: (status: import('../contracts/api-configuration').NativeModelCatalogResult) => void, onInitialPreview?: (preview: import('../contracts/agent-api-settings').AgentApiPreview) => void) {
      try {
        if (input.adaptationMode === 'official') {
          if (!adapter(agentId)?.setup?.services[input.serviceId]?.officialCatalog || !gateway.fetchNativeModelCatalog) return invalid
          if (onInitialPreview) {
            const initial = await gateway.prepareAgentApiSettings(agentId, revision, { kind: 'catalogPreview', resourceId: input.resourceId, serviceId: input.serviceId }, input.projectPath)
            if (!initial.ok) return initial
            onInitialPreview(initial.value)
          }
          const result = await gateway.fetchNativeModelCatalog(agentId, input.serviceId)
          if (!result.ok) return result
          onCatalogStatus?.(result.value)
          // 目录只在应用时获取；缓存缺失时由 Adapter 使用已加载的 Models.dev 补全。 / Fetch on Apply; Adapter fills from Models.dev only without a usable cache.
          if (result.value.hash && result.value.modelIds.length) {
            const selected = result.value.modelIds.includes(input.model ?? '') ? input.model! : result.value.modelIds[0]
            input = { ...input, model: selected, catalogModels: [selected], nativeCatalogHash: result.value.hash, previousInlineModels: undefined, modelDetails: undefined }
          } else input = { ...input, nativeCatalogHash: undefined, previousInlineModels: undefined }
        }
        const request = adapter(agentId)?.resolve(input)
        if (!request) return invalid
        const resolvedNames = { ...displayNames }
        for (const role of adapter(agentId)?.setup?.displayNameRoles ?? []) {
          if (!resolvedNames[role]?.trim() && request.roles[role]) resolvedNames[role] = adapter(agentId)?.defaultDisplayName?.(request.serviceId, request.roles[role]) ?? request.roles[role]
        }
        return await change(agentId, revision, { kind: 'apply', slotId, request, displayNames: resolvedNames }, confirm, request.projectPath)
      } catch { return invalid }
    },
    activate(agentId: string, revision: string, slot: AgentApiSlot, confirm?: ConfirmAgentApiChange) {
      return change(agentId, revision, { kind: 'apply', slotId: slot.id, request: slot.request, displayNames: slot.displayNames }, confirm, slot.request.projectPath)
    },
    official: (agentId: string, revision: string, confirm?: ConfirmAgentApiChange) => change(agentId, revision, { kind: 'official' }, confirm),
    remove: (agentId: string, revision: string, slotId: string, projectPath?: string) => gateway.changeAgentApiSettings(agentId, revision, { kind: 'remove', slotId }, undefined, projectPath),
    async fetchModels(key: ApiKeySummary) {
      const value = await gateway.readApiKeyValue(key.recordId)
      if (!value.ok) return value
      return gateway.fetchApiModels({ serviceId: key.serviceId, value: value.value })
    },
  }
}
export type AgentApiSettingsServices = ReturnType<typeof createAgentApiSettings>
