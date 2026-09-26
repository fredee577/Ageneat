import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { NativeInitializationStatus } from '../contracts/initialization'

/** 丢弃未执行整理前生成的本批备份。 / Discard the current batch backup before organization begins. */
export function discardPreparedBackup(backupId: string, gateway: NativeGateway): Promise<GatewayResult<NativeInitializationStatus>> {
  return gateway.discardPreparedBackup
    ? gateway.discardPreparedBackup({ backupId })
    : Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
}
