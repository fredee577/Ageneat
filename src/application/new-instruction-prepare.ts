import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativePrepareNewInstructionResult } from '../contracts/new-instruction'
import type { ScanReport } from '../contracts/scan-result'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

export function prepareNewInstruction(report: ScanReport, adapterRegistry: AdapterRegistry, nativeGateway: NativeGateway): Promise<GatewayResult<NativePrepareNewInstructionResult>> {
  const adapter = adapterRegistry.get(report.agentId)
  if (!adapter || !nativeGateway.prepareNewInstruction) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  return nativeGateway.prepareNewInstruction({ targets: adapter.createNewInstructionTargets() })
}
