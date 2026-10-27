import { invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { ConnectionResult, SkillImportServices } from '../application/skill-import'
const connections = new Map<string, { at: number; value: ConnectionResult }>()
export const skillImportServices: SkillImportServices = {
  availableTags: async () => { const catalog = await invoke<import('../contracts/library').LibraryCatalog>('read_library'); return [...new Set(catalog.resources.filter(r => r.kind === 'skill').flatMap(r => r.tags))] },
  begin: () => invoke('begin_skill_import'),
  prepare: (session, paths) => invoke('prepare_skill_import', { session, paths }),
  commit: request => invoke('commit_skill_import', { request }),
  clear: session => invoke('clear_skill_import', { session }),
  cancel: session => invoke('cancel_skill_import', { session }),
  choose: async kind => { const paths = await open({ directory: kind === 'folder', multiple: true, ...(kind === 'zip' ? { filters: [{ name: 'ZIP', extensions: ['zip'] }] } : {}) }); return paths ? typeof paths === 'string' ? [paths] : paths : [] },
  listenDrop: handler => getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'leave') handler({ type: 'leave' })
    else handler({ type: payload.type, x: payload.position.x / window.devicePixelRatio, y: payload.position.y / window.devicePixelRatio, paths: 'paths' in payload ? payload.paths : undefined })
  }),
  check: async (endpoint, signal, refresh) => {
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
    const cached = connections.get(endpoint)
    if (!refresh && cached && Date.now() - cached.at < 300000) return cached.value
    const requestId = crypto.randomUUID()
    const cancel = () => { void invoke('cancel_skill_import_connection', { requestId }).catch(() => undefined) }
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const value = await invoke<ConnectionResult>('check_skill_import_connection', { endpoint, requestId })
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
      connections.set(endpoint, { at: Date.now(), value }); return value
    } finally { signal.removeEventListener('abort', cancel) }
  },
}
