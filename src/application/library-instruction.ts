import { validateResourceText } from '../domain/resource-text'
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
      const name = request.name.trim(), note = request.note.trim()
      const validation = validateResourceText('name', request.name) ?? validateResourceText('note', request.note)
      if (validation) return { ok: false, error: validation }
      try { return await gateway.createLibraryInstruction!({ ...request, name, note, tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] }) }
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
      const note = request.note?.trim()
      const validation = (request.name !== undefined ? validateResourceText('name', request.name) : null) ?? (request.note !== undefined ? validateResourceText('note', request.note) : null)
      if (validation) return Promise.resolve({ ok: false, error: validation })
      return run(() => gateway.saveLibraryInstruction!({ ...request, ...(name !== undefined ? { name } : {}), ...(note !== undefined ? { note } : {}), ...(request.tags ? { tags: [...new Set(request.tags.map(tag => tag.trim()).filter(Boolean))] } : {}) }))
    },
  }
}
