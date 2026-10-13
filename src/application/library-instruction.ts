import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { InstructionDocument, SaveInstructionRequest } from '../contracts/library-instruction'
export interface InstructionServices {
  read: (id: string, path: string) => Promise<GatewayResult<InstructionDocument>>
  save: (request: SaveInstructionRequest) => Promise<GatewayResult<InstructionDocument>>
}
export function createInstructionServices(gateway: Pick<NativeGateway, 'readLibraryInstruction' | 'saveLibraryInstruction'>): InstructionServices {
  const run = async (operation: () => Promise<GatewayResult<InstructionDocument>>): Promise<GatewayResult<InstructionDocument>> => {
    try { return await operation() } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }
  return {
    read: (id, path) => run(() => gateway.readLibraryInstruction!(id, path)),
    save: request => run(() => gateway.saveLibraryInstruction!({ ...request, ...(request.tags ? { tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] } : {}) })),
  }
}
