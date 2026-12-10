import type { NativeInstructionServices } from './native-instruction'
import type { NativeGateway } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { ProjectFile } from '../contracts/project-write'

export function createNativeMcpServices(name: string, adapters: AdapterRegistry, gateway: Pick<NativeGateway, 'readNativeMcp' | 'saveNativeMcp'>, reveal: NativeInstructionServices['reveal'], onSaved: () => void): NativeInstructionServices {
  let snapshot: ProjectFile | undefined
  const document = (file: ProjectFile, agentId: Parameters<NativeInstructionServices['read']>[0]['agentId']) => {
    const value = adapters.get(agentId)?.previewMcp?.(new TextDecoder().decode(new Uint8Array(file.bytes ?? [])), name)
    if (!value || typeof value !== 'object') throw Error('Missing MCP')
    return { body: JSON.stringify(value, null, 2), checksum: file.hash!, tags: [] }
  }
  return {
    reveal,
    async read(target) {
      try {
        const result = await gateway.readNativeMcp!({ ...target, name })
        if (!result.ok) return result
        snapshot = result.value
        return { ok: true, value: document(result.value, target.agentId) }
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
    async save(request) {
      try {
        const adapter = adapters.get(request.agentId)
        if (!snapshot || !adapter?.editMcp) return { ok: false, error: { code: 'unsupported', params: {} } }
        let value: unknown
        try { value = JSON.parse(request.body) } catch { return { ok: false, error: { code: 'invalidRequest', params: {} } } }
        if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: { code: 'invalidRequest', params: {} } }
        const text = adapter.editMcp(new TextDecoder().decode(new Uint8Array(snapshot.bytes ?? [])), name, value as Record<string, unknown>)
        const result = await gateway.saveNativeMcp!({ agentId: request.agentId, scope: request.scope, path: request.path, filePath: request.filePath, name, expectedChecksum: request.expectedChecksum, file: { ...snapshot, bytes: [...new TextEncoder().encode(text)] } })
        if (!result.ok) return result
        snapshot = result.value
        onSaved()
        return { ok: true, value: document(result.value, request.agentId) }
      } catch { return { ok: false, error: { code: 'operationFailed', params: {} } } }
    },
  }
}
