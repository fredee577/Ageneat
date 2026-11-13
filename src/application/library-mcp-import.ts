import { createInstructionServices } from './library-instruction'
import type { NativeGateway } from './ports/native-gateway'

export function createMcpLibraryServices(gateway: Pick<NativeGateway, 'inspectMcpImport' | 'createLibraryMcp' | 'readLibraryMcp' | 'saveLibraryMcp' | 'saveLibraryMcpTools'>, probe?: ReturnType<typeof import('./mcp-probe').createMcpProbe>) {
  return {
    fetchTools: probe && gateway.saveLibraryMcpTools ? async (id: string, path: string, document: import('../contracts/library-instruction').InstructionDocument) => {
      let config
      try { config = JSON.parse(document.body) } catch { throw { code: 'invalidConfig' } }
      const result = await probe.run(config, ['tools'], true)
      if (result.handshake.status === 'failed') throw result.handshake.error
      const listing = result.lists.tools
      if (!listing || listing.status !== 'success') throw listing?.error ?? { code: 'invalidResponse' }
      const tools = listing.items.map(item => {
        if (typeof item.name !== 'string' || !item.name.trim()) throw { code: 'invalidResponse' }
        return { name: item.name, sizeBytes: new TextEncoder().encode(JSON.stringify(item)).byteLength, ...(typeof item.description === 'string' ? { description: item.description } : {}) }
      })
      const saved = await gateway.saveLibraryMcpTools!({ resourceId: id, path, expectedChecksum: document.checksum, tools })
      if (!saved.ok) throw { code: 'saveFailed' }
      return saved.value
    } : undefined,
    ...createInstructionServices({ createLibraryInstruction: request => gateway.createLibraryMcp!(request), readLibraryInstruction: (id, path) => gateway.readLibraryMcp!(id, path), saveLibraryInstruction: request => gateway.saveLibraryMcp!(request) }),
    inspectMcp: async (body: string) => {
      try { return await gateway.inspectMcpImport!(body) }
      catch { return { ok: false as const, error: { code: 'operationFailed' as const, params: {} } } }
    },
  }
}
