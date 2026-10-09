import type { NativeApplyNewInstructionRequest, NativeApplyNewInstructionResult, PreparedNewInstructionTarget } from '../contracts/new-instruction'
import type { GatewayResult, NativeGateway } from './ports/native-gateway'
import type { AgentId } from '../domain/agent'

export interface AppliedNewInstructionResult extends NativeApplyNewInstructionResult { writtenAgentIds: AgentId[] }

export async function applyNewInstruction(content: string, targets: readonly PreparedNewInstructionTarget[], nativeGateway: NativeGateway): Promise<GatewayResult<AppliedNewInstructionResult>> {
  if (!nativeGateway.applyNewInstruction) return Promise.resolve({ ok: false, error: { code: 'unsupported', params: {} } })
  const request: NativeApplyNewInstructionRequest = {
    content,
    targets: targets.map(({ agentId, fileName, originalPath, currentChecksum: expectedChecksum }) => ({ agentId, fileName, originalPath, expectedChecksum })),
  }
  const result = await nativeGateway.applyNewInstruction(request)
  if (!result.ok) return result
  // 只传播原生层确认写入的目标，未选 Agent 保持原统计。 / Propagate only confirmed writes; unselected agents retain their summaries.
  return { ok: true, value: { ...result.value, writtenAgentIds: [...new Set(targets.filter(target => result.value.writtenPaths.includes(target.originalPath)).map(target => target.agentId))] } }
}
