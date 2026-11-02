import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { InstructionDocument, SaveInstructionRequest } from '../contracts/library-instruction'
export interface InstructionServices {
  prepareRemove?: (id: string, path: string) => Promise<GatewayResult<import('../contracts/library-instruction').InstructionDeletePreview>>
  remove?: (request: import('../contracts/library-instruction').DeleteInstructionRequest) => Promise<GatewayResult<void>>
  read: (id: string, path: string) => Promise<GatewayResult<InstructionDocument>>
  save: (request: SaveInstructionRequest) => Promise<GatewayResult<InstructionDocument>>
}
export function createInstructionServices(gateway: Pick<NativeGateway, 'readLibraryInstruction' | 'saveLibraryInstruction' | 'deleteLibraryInstruction' | 'prepareDeleteLibraryInstruction'>): InstructionServices {
  const run = async (operation: () => Promise<GatewayResult<InstructionDocument>>): Promise<GatewayResult<InstructionDocument>> => {
    try { return await operation() } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }
  return {
    prepareRemove: gateway.prepareDeleteLibraryInstruction ? async (id, path) => {
      try { return await gateway.prepareDeleteLibraryInstruction!(id, path) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    } : undefined,
    remove: gateway.deleteLibraryInstruction ? async request => {
      try { return await gateway.deleteLibraryInstruction!(request) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    } : undefined,
    read: (id, path) => run(() => gateway.readLibraryInstruction!(id, path)),
    save: request => {
      const description = request.description?.trim()
      if (description !== undefined && (new TextEncoder().encode(description).length > 2000 || /[\r\n\0]/.test(description))) return Promise.resolve({ ok: false, error: { code: 'invalidRequest', params: {} } })
      return run(() => gateway.saveLibraryInstruction!({ ...request, ...(description !== undefined ? { description } : {}), ...(request.tags ? { tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] } : {}) }))
    },
  }
}
