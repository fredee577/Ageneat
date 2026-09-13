import type { NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult, PreparedNewInstructionTarget } from '../contracts/new-instruction'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'

export function applyNewInstruction(content: string, targets: readonly PreparedNewInstructionTarget[], nativeGateway: NativeGateway): Promise<GatewayResult<NativeApplyNewInstructionResult>> {
  if (!nativeGateway.applyNewInstruction) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  const request: NativeApplyNewInstructionRequest = {
    content,
    targets: targets.map(({ agentId, fileName, originalPath, currentChecksum: expectedChecksum }) => ({ agentId, fileName, originalPath, expectedChecksum })),
  }
  return nativeGateway.applyNewInstruction(request)
}
