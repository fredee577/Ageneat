import { projectPathKey } from '../domain/project-path'
import type { GatewayResult } from './ports/native-gateway'
import type { AgentAdapter } from './ports/agent-adapter'
import type { DiscoveredProject, ProjectDiscoveryServices, ProjectHistoryRequest, ProjectHistorySnapshot, ProjectListFilterDefinition, ProjectListItem } from '../contracts/project-discovery'

export function createProjectDiscoveryServices(adapters: AgentAdapter[], read: (request: ProjectHistoryRequest) => Promise<ProjectHistorySnapshot>, isManaged: (path: string, agentId: ProjectListItem['agentId']) => Promise<boolean> = async () => false, isHomeDirectory: (path: string) => Promise<boolean> = async () => false, validatePath?: (path: string) => Promise<GatewayResult<void>>): ProjectDiscoveryServices {
  const supported = adapters.filter((adapter) => adapter.projectHistoryRequest && adapter.interpretProjectHistory)
  const filters = [{ id: 'projects.missing', labelKey: 'projects.hideMissing', defaultEnabled: true, userConfigurable: true }, ...supported.flatMap((adapter) => adapter.projectListFilters ?? [])]
  let cached: { projects: DiscoveredProject[]; incomplete: boolean } | null = null
  const isEnabled = (definition: ProjectListFilterDefinition, states: Readonly<Record<string, boolean>>) => definition.userConfigurable ? (states[definition.id] ?? definition.defaultEnabled) : definition.defaultEnabled
  return {
    agentIds: supported.map((adapter) => adapter.agentId),
    filters,
    async load(filterStates = {}, refresh = false) {
      if (!cached || refresh) {
        const results = await Promise.allSettled(supported.map(async (adapter) => adapter.interpretProjectHistory!(await read(adapter.projectHistoryRequest!))))
        cached = { projects: [], incomplete: false }
        for (const result of results) {
          if (result.status === 'rejected') { cached.incomplete = true; continue }
          cached.incomplete ||= result.value.incomplete
          cached.projects.push(...result.value.projects)
        }
      }
      const projects = new Map<string, ProjectListItem>()
      let incomplete = cached.incomplete
      const activeFilters = new Set(filters.filter((definition) => isEnabled(definition, filterStates)).map((definition) => definition.id))
      for (const project of cached.projects) {
        if (project.filterReasons?.some((reason) => activeFilters.has(reason))) continue
          // 空历史目录不作为项目展示。 / Hide empty history directories without a resolved path.
        if (!project.path && project.sessionIds.length === 0) continue
        const id = `${project.agentId}:${project.path ? projectPathKey(project.path) : `unknown:${project.source}`}`
        const existing = projects.get(id)
        const sessionIds = [...new Set([...(existing?.sessionIds ?? []), ...project.sessionIds])]
        const sessionFiles = [...new Map([...(existing?.sessionFiles ?? []), ...(project.sessionFiles ?? [])].map((file) => [file.id, file])).values()]
        const createdAt = [existing?.createdAt, project.createdAt].filter((value): value is number => typeof value === 'number' && value > 0)
        const previousTime = existing?.createdAt && existing.createdAt > 0 ? existing.createdAt : Infinity
        const nextTime = project.createdAt && project.createdAt > 0 ? project.createdAt : Infinity
        const createdBy = nextTime < previousTime ? project.createdBy : previousTime < nextTime ? existing?.createdBy
          : Number.isFinite(nextTime) && existing?.createdBy === project.createdBy ? project.createdBy : 'unknown'
        projects.set(id, { ...project, createdBy: createdBy ?? 'unknown', createdAt: createdAt.length ? Math.min(...createdAt) : undefined, updatedAt: Math.max(existing?.updatedAt ?? 0, project.updatedAt ?? 0), id, name: project.path?.split(/[\\/]/).filter(Boolean).at(-1) ?? project.path ?? '', sessionIds, sessionFiles, sessionCount: sessionIds.length })
      }
      const items = [...projects.values()]
      for (let offset = 0; offset < items.length; offset += 8) {
        await Promise.all(items.slice(offset, offset + 8).map(async (project) => {
          try {
            // 过滤依据是路径状态，不是错误文案；读取异常仍保留。 / Filter by path state, never error text; retain read failures.
            if (!project.path || /^(?:\/+|[a-z]:[\\/]+)$/i.test(project.path)) {
              project.pathStatus = 'invalid'
              project.managed = false
              return
            }
            if (validatePath) {
              const result = await validatePath(project.path)
              const reason = result.ok ? undefined : result.error.params.reason
              project.isHomeDirectory = reason === 'homeFolder'
              project.pathStatus = result.ok || project.isHomeDirectory ? 'available' : reason === 'missingFolder' ? 'missing' : reason === 'invalidFolder' ? 'invalid' : 'unreadable'
              if (project.pathStatus !== 'available') {
                project.managed = false
                incomplete ||= project.pathStatus === 'unreadable'
                return
              }
            } else project.isHomeDirectory = await isHomeDirectory(project.path)
            project.managed = project.path && !project.isHomeDirectory ? await isManaged(project.path, project.agentId) : false
          }
          catch { project.managed = false; incomplete = true }
        }))
      }
      return { projects: items.filter(project => !activeFilters.has('projects.missing') || (project.pathStatus !== 'missing' && project.pathStatus !== 'invalid')).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)), incomplete }
    },
  }
}
