import type { DiscoveredProject, ProjectHistorySnapshot } from '../../contracts/project-discovery'
import { sessionFileId, sessionMetadata, sessionRecords } from './project-session'

export const projectHistoryRequest = { agentId: 'codexCli' as const, root: '.codex/sessions' }

export function interpretProjectHistory(snapshot: ProjectHistorySnapshot): { projects: DiscoveredProject[]; incomplete: boolean } {
  const titles = new Map<string, string>()
  for (const record of sessionRecords(snapshot.indexContent ?? '')) {
    if (typeof record.id === 'string' && typeof record.thread_name === 'string') titles.set(record.id, record.thread_name)
  }
  const sessions = new Map<string, DiscoveredProject>()
  let incomplete = snapshot.incomplete
  for (const file of snapshot.files) {
    const id = sessionFileId(file.name)
    if (!id || !/^\d{4}\/\d{2}\/\d{2}$/.test(file.directory)) continue
    try {
      const meta = sessionMetadata(file.content, id)
      if (!meta) continue
      if (!meta.path) incomplete = true
      const project: DiscoveredProject = { agentId: 'codexCli', source: `${file.directory}/${file.name}`, path: meta.path, sessionIds: [id], updatedAt: file.modifiedAt ?? (Date.parse(meta.timestamp) || 0),
        sessionFiles: [{ id, path: `${projectHistoryRequest.root}/${file.directory}/${file.name}`, ...(titles.has(id) ? { title: titles.get(id) } : {}) }] }
      const previous = sessions.get(id)
      if (!previous || (project.updatedAt ?? 0) > (previous.updatedAt ?? 0)) sessions.set(id, project)
    } catch { incomplete = true }
  }
  return { projects: [...sessions.values()], incomplete }
}
