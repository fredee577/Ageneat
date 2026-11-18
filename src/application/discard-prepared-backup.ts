import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { NativeInitializationStatus } from '../contracts/initialization'

export function discardPreparedBackup(backupId: string, gateway: NativeGateway): Promise<GatewayResult<NativeInitializationStatus>> {
  return gateway.discardPreparedBackup
    ? gateway.discardPreparedBackup({ backupId })
    : Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
}
