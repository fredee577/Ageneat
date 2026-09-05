import type { AgentDiscoveryRequest, AgentDiscoveryResult } from '../../contracts/agent-discovery'
import type { AppError } from '../../contracts/app-error'
import type { NativeScanRequest, NativeScanResult } from '../../contracts/native-scan'
import type { LocalFileReference } from '../../contracts/local-file-action'

export type GatewayResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AppError }

export interface NativeGateway {
  discoverAgents(request: AgentDiscoveryRequest): Promise<GatewayResult<AgentDiscoveryResult>>
  scanUserResources(request: NativeScanRequest): Promise<GatewayResult<NativeScanResult>>
  revealLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>>
  openLocalFile(reference: LocalFileReference): Promise<GatewayResult<void>>
}
