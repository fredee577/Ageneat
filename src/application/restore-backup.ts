import type { NativeRestoreBackupResult } from '../contracts/backup'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'

export function restoreBackup(
  backupId: string,
  nativeGateway: NativeGateway,
  agentId?: AgentId,
): Promise<GatewayResult<NativeRestoreBackupResult>> {
  return nativeGateway.restoreBackup({ backupId, agentId })
}
