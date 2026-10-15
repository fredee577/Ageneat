import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { Preferences } from '../contracts/preferences'
export interface PreferenceServices {
  load: () => Promise<GatewayResult<Preferences>>
  save: (preferences: Preferences) => Promise<GatewayResult<Preferences>>
}
export function createPreferenceServices(gateway: Pick<NativeGateway, 'readPreferences' | 'savePreferences'>): PreferenceServices {
  async function run(operation: (() => Promise<GatewayResult<Preferences>>) | undefined): Promise<GatewayResult<Preferences>> {
    try { return operation ? await operation() : { ok: false, error: { code: 'unsupported', params: {} } } }
    catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }
  return { load: () => run(gateway.readPreferences?.bind(gateway)), save: preferences => run(gateway.savePreferences ? () => gateway.savePreferences!(preferences) : undefined) }
}
