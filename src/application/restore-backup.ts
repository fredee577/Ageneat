import type { NativeRestoreBackupResult } from '../contracts/backup'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'

/** 独立的备份恢复入口，可供设置页和开发期调试入口复用。 */
export function restoreBackup(
  backupId: string,
  nativeGateway: NativeGateway,
  agentId?: AgentId,
): Promise<GatewayResult<NativeRestoreBackupResult>> {
  return nativeGateway.restoreBackup({ backupId, agentId })
}
