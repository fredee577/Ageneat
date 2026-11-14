import type { ApiConfigurationInput, ApiConfigurationPreview, ApiConfigurationTarget } from '../contracts/api-configuration'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'

type Gateway = Required<Pick<NativeGateway, 'prepareApiConfiguration' | 'applyApiConfiguration' | 'recoverApiConfiguration'>>
export function createApiConfigurationServices(adapters: AdapterRegistry, gateway: Gateway) {
  return {
    async prepare(input: ApiConfigurationInput): Promise<GatewayResult<ApiConfigurationPreview>> {
      const adapter = adapters.get(input.agentId as AgentId)?.apiConfiguration
      if (!adapter) return { ok: false, error: { code: 'unsupported', params: {} } }
      try { return await gateway.prepareApiConfiguration(adapter.resolve(input)) }
      catch (error) { return { ok: false, error: { code: error instanceof Error && error.message === 'unsupported' ? 'unsupported' : 'invalidRequest', params: {} } } }
    },
    apply: (preview: ApiConfigurationPreview) => gateway.applyApiConfiguration(preview),
    recover: (target: ApiConfigurationTarget) => gateway.recoverApiConfiguration(target),
  }
}
