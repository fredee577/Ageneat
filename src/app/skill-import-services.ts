import { invoke, Channel } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import type { SkillImportServices } from '../application/skill-import'
export const skillImportServices: SkillImportServices = {
  availableTags: async () => { const catalog = await invoke<import('../contracts/library').LibraryCatalog>('read_library'); return [...new Set(catalog.resources.filter(r => r.kind === 'skill').flatMap(r => r.tags))] },
  prepareNpx: (session, input, onProgress) => {
    const progress = new Channel<import('../application/skill-import').DownloadProgress>()
    progress.onmessage = onProgress
    return invoke('prepare_npx_skills', { session, input, progress })
  },
  prepareGithub: (session, url, onProgress) => {
    const progress = new Channel<import('../application/skill-import').DownloadProgress>()
    progress.onmessage = onProgress
    return invoke('prepare_github_skills', { session, url, progress })
  },
  begin: () => invoke('begin_skill_import'),
  prepare: (session, paths) => invoke('prepare_skill_import', { session, paths }),
  commit: request => invoke('commit_skill_import', { request }),
  discard: (session, candidates) => invoke('discard_skill_import_candidates', { session, candidates }),
  clear: session => invoke('clear_skill_import', { session }),
  cancel: session => invoke('cancel_skill_import', { session }),
  choose: async kind => { const paths = await open({ directory: kind === 'folder', multiple: true, ...(kind === 'zip' ? { filters: [{ name: 'ZIP', extensions: ['zip'] }] } : {}) }); return paths ? typeof paths === 'string' ? [paths] : paths : [] },
  listenDrop: handler => getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'leave') handler({ type: 'leave' })
    else handler({ type: payload.type, x: payload.position.x / window.devicePixelRatio, y: payload.position.y / window.devicePixelRatio, paths: 'paths' in payload ? payload.paths : undefined })
  }),
}
