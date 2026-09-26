import type { AgentAdapter } from './ports/agent-adapter'
import type { ProjectDiscoveryServices, ProjectHistoryRequest, ProjectHistorySnapshot, ProjectListItem } from '../contracts/project-discovery'

export function createProjectDiscoveryServices(adapters: AgentAdapter[], read: (request: ProjectHistoryRequest) => Promise<ProjectHistorySnapshot>, isManaged: (path: string, agentId: ProjectListItem['agentId']) => Promise<boolean> = async () => false): ProjectDiscoveryServices {
  const supported = adapters.filter((adapter) => adapter.projectHistoryRequest && adapter.interpretProjectHistory)
  return {
    agentIds: supported.map((adapter) => adapter.agentId),
    async load() {
      const results = await Promise.allSettled(supported.map(async (adapter) => adapter.interpretProjectHistory!(await read(adapter.projectHistoryRequest!))))
      const projects = new Map<string, ProjectListItem>()
      let incomplete = false
      for (const result of results) {
        if (result.status === 'rejected') { incomplete = true; continue }
        incomplete ||= result.value.incomplete
        for (const project of result.value.projects) {
          // 空历史目录不作为项目展示。 / Hide empty history directories without a resolved path.
          if (!project.path && project.sessionIds.length === 0) continue
          const id = `${project.agentId}:${project.path ?? `unknown:${project.source}`}`
          const existing = projects.get(id)
          const sessionIds = [...new Set([...(existing?.sessionIds ?? []), ...project.sessionIds])]
          const sessionFiles = [...new Map([...(existing?.sessionFiles ?? []), ...(project.sessionFiles ?? [])].map((file) => [file.id, file])).values()]
          projects.set(id, { ...project, updatedAt: Math.max(existing?.updatedAt ?? 0, project.updatedAt ?? 0), id, name: project.path?.split(/[\\/]/).filter(Boolean).at(-1) ?? project.path ?? '', sessionIds, sessionFiles, sessionCount: sessionIds.length })
        }
      }
      const items = [...projects.values()]
      for (let offset = 0; offset < items.length; offset += 8) {
        await Promise.all(items.slice(offset, offset + 8).map(async (project) => {
          try { project.managed = project.path ? await isManaged(project.path, project.agentId) : false }
          catch { project.managed = false; incomplete = true }
        }))
      }
      return { projects: items.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), incomplete }
    },
  }
}
