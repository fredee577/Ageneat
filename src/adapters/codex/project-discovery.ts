import { codexRules } from '../agent-rules'
import type { DiscoveredProject, ProjectHistorySnapshot, ProjectListFilterDefinition } from '../../contracts/project-discovery'
import { sessionFileId, sessionMetadata, sessionRecords } from './project-session'

export const projectHistoryRequest = { agentId: 'codex' as const, root: codexRules.projectHistoryRoot }
export const projectListFilters: readonly ProjectListFilterDefinition[] = [{
  id: 'codex.desktopScratchPath', labelKey: 'projectFilters.codexDesktopScratch', defaultEnabled: false, userConfigurable: true,
}]

function isDesktopScratchPath(path: string | null): boolean {
  return Boolean(path && /(?:^|[\\/])Documents[\\/]Codex[\\/]\d{4}-\d{2}-\d{2}[\\/]/.test(path))
}

function timestampRange(content: string): { createdAt?: number; updatedAt?: number } {
  const timestamps = sessionRecords(content).map((record) => typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN).filter(Number.isFinite)
  return timestamps.length ? { createdAt: Math.min(...timestamps), updatedAt: Math.max(...timestamps) } : {}
}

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
      const headTimes = timestampRange(file.content)
      const tailTimes = timestampRange(file.tailContent ?? '')
      const metaTime = typeof meta.timestamp === 'string' ? Date.parse(meta.timestamp) : NaN
      const createdAt = headTimes.createdAt ?? (Number.isFinite(metaTime) ? metaTime : undefined)
      const updatedAt = file.name.endsWith('.zst') && file.truncated ? file.modifiedAt : tailTimes.updatedAt ?? headTimes.updatedAt ?? (Number.isFinite(metaTime) ? metaTime : undefined) ?? file.modifiedAt
      const project: DiscoveredProject = { agentId: 'codex', source: `${file.directory}/${file.name}`, path: meta.path, sessionIds: [id], createdBy: meta.origin, createdAt, updatedAt,
        ...(isDesktopScratchPath(meta.path) ? { filterReasons: ['codex.desktopScratchPath'] } : {}),
        sessionFiles: [{ id, path: `${projectHistoryRequest.root}/${file.directory}/${file.name}`, ...(titles.has(id) ? { title: titles.get(id) } : {}) }] }
      const previous = sessions.get(id)
      const earliestCreatedAt = [previous?.createdAt, project.createdAt].filter((value): value is number => typeof value === 'number' && value > 0)
      const selected = !previous || (previous.source.endsWith('.zst') && !project.source.endsWith('.zst')) || (previous.source.endsWith('.zst') === project.source.endsWith('.zst') && (project.updatedAt ?? 0) > (previous.updatedAt ?? 0)) ? project : previous
      sessions.set(id, { ...selected, createdAt: earliestCreatedAt.length ? Math.min(...earliestCreatedAt) : undefined, updatedAt: Math.max(previous?.updatedAt ?? 0, project.updatedAt ?? 0) })
    } catch { incomplete = true }
  }
  return { projects: [...sessions.values()].map(project => ({ ...project, discoveryIncomplete: incomplete })), incomplete }
}
