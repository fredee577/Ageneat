import { createInstructionServices } from './library-instruction'
import type { NativeGateway } from './ports/native-gateway'

export function createMcpLibraryServices(gateway: Pick<NativeGateway, 'inspectMcpImport' | 'createLibraryMcp' | 'readLibraryMcp' | 'saveLibraryMcp'>) {
  return {
    ...createInstructionServices({ createLibraryInstruction: request => gateway.createLibraryMcp!(request), readLibraryInstruction: (id, path) => gateway.readLibraryMcp!(id, path), saveLibraryInstruction: request => gateway.saveLibraryMcp!(request) }),
    inspectMcp: async (body: string) => {
      try { return await gateway.inspectMcpImport!(body) }
      catch { return { ok: false as const, error: { code: 'operationFailed' as const, params: {} } } }
    },
  }
}
