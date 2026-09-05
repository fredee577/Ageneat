import type { AgentId, AgentSupportStatus } from '../../domain/agent'
import type { NativeScanRequest, NativeScanResult } from '../../contracts/native-scan'
import type { ScanReport, ScanResourceKind } from '../../contracts/scan-result'

export interface AgentAdapter {
  readonly agentId: AgentId
  readonly supportStatus: AgentSupportStatus
  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest
  createFollowUpUserScanRequest?(kind: ScanResourceKind, result: NativeScanResult): NativeScanRequest | null
  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport
}
