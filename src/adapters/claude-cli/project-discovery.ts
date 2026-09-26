import type { DiscoveredProject, ProjectHistorySnapshot } from '../../contracts/project-discovery'

export const projectHistoryRequest = { agentId: 'claudeCli' as const, root: '.claude/projects' }

export function interpretProjectHistory(snapshot: ProjectHistorySnapshot): { projects: DiscoveredProject[]; incomplete: boolean } {
  const projects: DiscoveredProject[] = []
  let incomplete = snapshot.incomplete
  for (const directory of snapshot.directories) {
    const groups = new Map<string | null, Set<string>>()
    for (const file of snapshot.files.filter((file) => file.directory === directory)) {
      // 只统计顶层 UUID 主会话；子代理文件不算独立会话。 / Count top-level UUID sessions, not subagents.
      const id = file.name.match(/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i)?.[1]
      if (!id) continue
      let path: string | null = null
      let sidechain = false
      for (const line of file.content.split('\n')) {
        try {
          const record = JSON.parse(line)
          if (!record || record.sessionId !== id) continue
          if (record.isSidechain === true) { sidechain = true; break }
          if (typeof record.cwd === 'string' && /^(\/|[a-z]:[\\/])/i.test(record.cwd)) {
            path = /^[a-z]:[\\/]$/i.test(record.cwd) ? record.cwd : record.cwd.replace(/[\\/]+$/, '') || '/'
            break
          }
        } catch { /* 不完整或损坏的行不阻止其他会话发现。 / Ignore malformed lines independently. */ }
      }
      if (sidechain) continue
      if (!path) incomplete = true
      const ids = groups.get(path) ?? new Set<string>()
      ids.add(id)
      groups.set(path, ids)
    }
    if (!groups.size) groups.set(null, new Set())
    for (const [path, ids] of groups) projects.push({ agentId: 'claudeCli', source: directory, path, sessionIds: [...ids], updatedAt: Math.max(0, ...snapshot.files.filter((file) => file.directory === directory && ids.has(file.name.replace(/\.jsonl$/, ''))).map((file) => file.modifiedAt ?? 0)), sessionFiles: [...ids].map((id) => ({ id, path: `.claude/projects/${directory}/${id}.jsonl` })) })
  }
  return { projects, incomplete }
}
