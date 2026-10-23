import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { InstructionDocument } from '../contracts/library-instruction'
import type { NativeInstructionSave, NativeInstructionTarget } from '../contracts/instruction-overview'
export interface NativeInstructionServices {
  read: (target: NativeInstructionTarget) => Promise<GatewayResult<InstructionDocument>>
  save: (request: NativeInstructionSave) => Promise<GatewayResult<InstructionDocument>>
  reveal: (target: NativeInstructionTarget) => Promise<GatewayResult<void>>
}
export function createNativeInstructionServices(gateway: Pick<NativeGateway, 'readNativeInstruction' | 'saveNativeInstruction'>, reveal: NativeInstructionServices['reveal']): NativeInstructionServices {
  const run = async (operation: () => Promise<GatewayResult<InstructionDocument>>): Promise<GatewayResult<InstructionDocument>> => {
    try { return await operation() } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }
  return { read: target => run(() => gateway.readNativeInstruction!(target)), save: request => run(() => gateway.saveNativeInstruction!(request)), reveal }
}
