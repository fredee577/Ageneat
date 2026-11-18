import { isAbsoluteProjectPath } from '../../domain/project-path'
import { claudeRules } from '../agent-rules'
import type { DiscoveredProject, ProjectHistorySnapshot } from '../../contracts/project-discovery'

export const projectHistoryRequest = { agentId: 'claude' as const, root: claudeRules.projectHistoryRoot }

function timestampRange(content: string): { createdAt?: number; updatedAt?: number } {
  const timestamps = content.split('\n').flatMap((line) => {
    try {
      const timestamp = JSON.parse(line)?.timestamp
      const value = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN
      return Number.isFinite(value) ? [value] : []
    } catch { return [] }
  })
  return timestamps.length ? { createdAt: Math.min(...timestamps), updatedAt: Math.max(...timestamps) } : {}
}

type ProjectGroup = { ids: Set<string>; createdAt?: number; updatedAt?: number }

export function interpretProjectHistory(snapshot: ProjectHistorySnapshot): { projects: DiscoveredProject[]; incomplete: boolean } {
  const projects: DiscoveredProject[] = []
  let incomplete = snapshot.incomplete
  // 登记补全无历史项目，不将 lastSessionId 当作仍存在的会话。 / Registry entries survive history cleanup; never count lastSessionId as a live session.
  if (snapshot.indexContent) {
    try {
      const registry = JSON.parse(snapshot.indexContent)?.projects
      if (registry && typeof registry === 'object' && !Array.isArray(registry)) {
        for (const registeredPath of Object.keys(registry)) {
          if (!isAbsoluteProjectPath(registeredPath)) continue
          const path = /^[a-z]:[\\/]$/i.test(registeredPath) ? registeredPath : registeredPath.replace(/[\\/]+$/, '') || '/'
          projects.push({ agentId: 'claude', source: '.claude.json', path, sessionIds: [], sessionFiles: [] })
        }
      }
    } catch { incomplete = true }
  }
  for (const directory of snapshot.directories) {
    const groups = new Map<string | null, ProjectGroup>()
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
          if (typeof record.cwd === 'string' && isAbsoluteProjectPath(record.cwd)) {
            path = /^[a-z]:[\\/]$/i.test(record.cwd) ? record.cwd : record.cwd.replace(/[\\/]+$/, '') || '/'
            break
          }
        } catch { /* 不完整或损坏的行不阻止其他会话发现。 / Ignore malformed lines independently. */ }
      }
      if (sidechain) continue
      if (!path) incomplete = true
      const group = groups.get(path) ?? { ids: new Set<string>() }
      group.ids.add(id)
      const headTimes = timestampRange(file.content)
      const tailTimes = timestampRange(file.tailContent ?? '')
      const createdAt = headTimes.createdAt
      const updatedAt = tailTimes.updatedAt ?? headTimes.updatedAt ?? file.modifiedAt
      if (createdAt && (!group.createdAt || createdAt < group.createdAt)) group.createdAt = createdAt
      if (updatedAt && (!group.updatedAt || updatedAt > group.updatedAt)) group.updatedAt = updatedAt
      groups.set(path, group)
    }
    if (!groups.size) groups.set(null, { ids: new Set() })
    for (const [path, group] of groups) projects.push({ agentId: 'claude', source: directory, path, sessionIds: [...group.ids], createdAt: group.createdAt, updatedAt: group.updatedAt, sessionFiles: [...group.ids].map((id) => ({ id, path: `${claudeRules.projectHistoryRoot}/${directory}/${id}.jsonl` })) })
  }
  return { projects, incomplete }
}
