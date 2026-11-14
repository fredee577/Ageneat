import { createApiConfigurationServices } from '../application/api-configuration'
import { createAdapterRegistry } from './adapter-registry'
import { TauriNativeGateway } from './tauri-client'

// 独立入口暂不接入页面。 / Standalone composition; UI integration is deferred.
export function createApiConfiguration() {
  return createApiConfigurationServices(createAdapterRegistry(), new TauriNativeGateway())
}
