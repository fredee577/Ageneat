import type { NativeGateway, GatewayResult } from './ports/native-gateway'
import type { InstructionDocument, SaveInstructionRequest } from '../contracts/library-instruction'
export interface InstructionServices {
  fetchTools?: (id: string, path: string, document: InstructionDocument) => Promise<InstructionDocument>

  inspectMcp?: (body: string) => Promise<GatewayResult<import('../contracts/library-instruction').McpImportInspection>>
  create?: (request: import('../contracts/library-instruction').CreateInstructionRequest) => Promise<GatewayResult<string>>
  prepareRemove?: (id: string, path: string) => Promise<GatewayResult<import('../contracts/library-instruction').InstructionDeletePreview>>
  remove?: (request: import('../contracts/library-instruction').DeleteInstructionRequest) => Promise<GatewayResult<void>>
  read: (id: string, path: string) => Promise<GatewayResult<InstructionDocument>>
  save: (request: SaveInstructionRequest) => Promise<GatewayResult<InstructionDocument>>
}
export function createInstructionServices(gateway: Pick<NativeGateway, 'createLibraryInstruction' | 'readLibraryInstruction' | 'saveLibraryInstruction' | 'deleteLibraryInstruction' | 'prepareDeleteLibraryInstruction'>): InstructionServices {
  const run = async (operation: () => Promise<GatewayResult<InstructionDocument>>): Promise<GatewayResult<InstructionDocument>> => {
    try { return await operation() } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
  }
  return {
    create: gateway.createLibraryInstruction ? async request => {
      const name = request.name.trim(), description = request.description.trim()
      if (!name || [...name].length > 100 || /[\r\n\0]/.test(name + description) || new TextEncoder().encode(description).length > 2000) return { ok: false, error: { code: 'invalidRequest', params: {} } }
      try { return await gateway.createLibraryInstruction!({ ...request, name, description, tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] }) }
      catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    } : undefined,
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
      const name = request.name?.trim()
      if (name !== undefined && (!name || [...name].length > 100 || /[\r\n\0]/.test(name))) return Promise.resolve({ ok: false, error: { code: 'invalidRequest', params: {} } })
      const description = request.description?.trim()
      if (description !== undefined && (new TextEncoder().encode(description).length > 2000 || /[\r\n\0]/.test(description))) return Promise.resolve({ ok: false, error: { code: 'invalidRequest', params: {} } })
      return run(() => gateway.saveLibraryInstruction!({ ...request, ...(name !== undefined ? { name } : {}), ...(description !== undefined ? { description } : {}), ...(request.tags ? { tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] } : {}) }))
    },
  }
}
