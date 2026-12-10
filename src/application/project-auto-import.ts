import { scopeImportRules } from './agent-capabilities'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { GatewayResult } from './ports/native-gateway'
import type { LibraryCatalog } from '../contracts/library'
import type { AgentId } from '../domain/agent'
import type { AutoImportCandidate, AutoImportRequest, AutoImportScan, AutoImportView } from '../contracts/project-auto-import'
import type { ResourcePolicies } from '../contracts/resource-policy'
import { resolveResourcePolicy } from './resource-policy'

export interface ProjectAutoImportGateway {
  readAutoImportIgnoredResources?(): Promise<GatewayResult<string[]>>
  silentDiscoveryErrors?: boolean
  invalidateDiscovery?(path?: string, agent?: AgentId): void;
  scan(request: AutoImportRequest): Promise<GatewayResult<AutoImportScan>>
  readLibrary(): Promise<GatewayResult<LibraryCatalog>>
  importResource(path: string, agentId: AgentId, candidate: AutoImportCandidate): Promise<GatewayResult<boolean>>
}
export interface AutoImportRules {
  paths: { skillRoot: string; mcpPaths: string[] }
  discover(scan: AutoImportScan): { candidates: AutoImportCandidate[]; issues: AutoImportView['issues'] }
}
export type ProjectAutoImportServices = ReturnType<typeof createProjectAutoImport>
export function createProjectAutoImport(adapters: AdapterRegistry, gateway: ProjectAutoImportGateway, policies: ResourcePolicies, rulesFor: (agent: AgentId) => AutoImportRules | undefined = agent => {
  const adapter = adapters.get(agent)
  return adapter?.projectImportPaths && adapter.discoverProjectImports ? { paths: adapter.projectImportPaths, discover: scan => adapter.discoverProjectImports!(scan) } : undefined
}, scope: 'project' | 'user' = 'project') {
  let enabled = false, epoch = 0
  let lastProject: { path: string; agent: AgentId } | undefined
  const revisions = new Map<string, number>()
  const cache = new Map<string, AutoImportView>()
  const running = new Map<string, { id: string; promise: Promise<void> }>()
  const imports = new Map<string, Promise<GatewayResult<boolean>>>()
  const listeners = new Map<string, Set<(view: AutoImportView) => void>>()
  const key = (path: string, agent: AgentId) => JSON.stringify([agent, path])
  const snapshot = (view: AutoImportView): AutoImportView => ({ rows: view.rows.map(row => ({ ...row })), issues: view.issues.map(issue => ({ ...issue })) })
  const emit = (id: string, view: AutoImportView) => { cache.set(id, snapshot(view)); listeners.get(id)?.forEach(listener => listener(snapshot(view))) }
  const reason = (error: import('../contracts/app-error').AppError) => String(error.params.reason ?? error.code)
  async function perform(path: string, agent: AgentId) {
    const id = key(path, agent), generation = epoch, revision = revisions.get(id) ?? 0
    const rules = scopeImportRules(adapters, agent, scope, rulesFor(agent))
    if (!rules) return
    const current = () => enabled && epoch === generation && (revisions.get(id) ?? 0) === revision
    try {
      const scan = await gateway.scan({ path, agentId: agent, ...rules.paths })
      if (!current()) return
      if (!scan.ok) { emit(id, { rows: [], issues: [{ kind: 'project', path, reason: reason(scan.error) }] }); return }
      const parsed = rules.discover(scan.value)
      if (gateway.silentDiscoveryErrors) {
        parsed.candidates = parsed.candidates.filter(row => !row.error)
        parsed.issues = []
      }
      const catalog = await gateway.readLibrary()
      if (!current()) return
      if (!catalog.ok) { emit(id, { rows: [], issues: [...parsed.issues, { kind: 'library', path: 'Library', reason: reason(catalog.error) }] }); return }
      const ignored = await gateway.readAutoImportIgnoredResources?.()
      if (!current()) return
      if (ignored && !ignored.ok) { emit(id, { rows: [], issues: [{ kind: 'library', path: 'Library', reason: reason(ignored.error) }] }); return }
      const ignoredIds = new Set(ignored?.ok ? ignored.value : [])
      const known = new Set(catalog.value.resources.map(resource => resource.id))
      const view: AutoImportView = { issues: parsed.issues, rows: parsed.candidates.filter(item => { const policy = resolveResourcePolicy({ agentId: agent, scope, kind: item.kind, resourceId: `${item.kind}:${item.name}` }, policies); return !ignoredIds.has(item.resourceId) && policy.scan && policy.import && policy.access !== 'readOnly' }).map(item => ({ ...item, directTarget: scan.value.directTargets?.[item.path], status: item.error ? 'failed' : known.has(item.resourceId) ? undefined : 'notInLibrary' })) }
      emit(id, view)
      for (const row of view.rows) {
        if (!current()) return
        if (row.status !== 'notInLibrary') continue
        row.status = 'importing'; emit(id, view)
        // 跨项目共享入库任务；后端仍独立检查目标并禁止覆盖。 / Share imports across projects; backend independently rejects overwrites.
        let operation = imports.get(row.resourceId)
        if (!operation) {
          const { directTarget: _directTarget, ...candidate } = row
          operation = gateway.importResource(path, agent, candidate).catch(() => ({ ok: false as const, error: { code: 'operationFailed' as const, params: { reason: 'writeFailed' } } }))
          imports.set(row.resourceId, operation)
          void operation.finally(() => { if (imports.get(row.resourceId) === operation) imports.delete(row.resourceId) })
        }
        const result = await operation
        if (!current()) return
        row.status = result.ok ? result.value ? 'added' : undefined : 'failed'
        if (!result.ok) row.error = reason(result.error)
        emit(id, view)
      }
    } catch { if (current()) emit(id, { rows: [], issues: [{ kind: 'project', path, reason: 'readFailed' }] }) }
  }
  function discover(path: string, agent: AgentId): Promise<void> {
    const id = key(path, agent), task = `${epoch}:${revisions.get(id) ?? 0}:${id}`
    const active = running.get(task)
    if (active) return active.promise
    if (!enabled || cache.has(id)) return Promise.resolve()
    const promise = perform(path, agent).finally(() => { running.delete(task) })
    running.set(task, { id, promise })
    return promise
  }
  // 中间进度缓存不代表完成；纳管等待整轮及失效轮次的在途写入。 / Progress caches are not completion; await the full batch and stale in-flight writes.
  async function run(path: string, agent: AgentId): Promise<void> {
    const id = key(path, agent)
    while (true) {
      const generation = epoch, revision = revisions.get(id) ?? 0
      await discover(path, agent)
      await Promise.all([...running.values()].filter(task => task.id === id).map(task => task.promise))
      if (generation === epoch && revision === (revisions.get(id) ?? 0)) return
    }
  }
  return {
    run,
    setEnabled(value: boolean) {
      if (enabled === value) return
      enabled = value; epoch++; cache.clear()
      if (enabled) {
        // Agent 与 Shared 可同时订阅，开启时恢复所有可见入口。 / Resume every subscribed scope, including Agent and Shared.
        for (const [id, subscribers] of listeners) if (subscribers.size) {
          const [agent, path] = JSON.parse(id) as [AgentId, string]
          void discover(path, agent)
        }
        if (lastProject) void discover(lastProject.path, lastProject.agent)
      }
    },
    invalidate(path?: string, agent?: AgentId) {
      gateway.invalidateDiscovery?.(path, agent)
      if (path !== undefined && agent) { const id = key(path, agent); revisions.set(id, (revisions.get(id) ?? 0) + 1); cache.delete(id) }
      else { epoch++; cache.clear(); revisions.clear() }
    },
    clearCurrent() { lastProject = undefined },
    open(path: string, agent: AgentId, listener: (view: AutoImportView) => void) {
      lastProject = { path, agent }
      const id = key(path, agent)
      if (!listeners.has(id)) listeners.set(id, new Set())
      listeners.get(id)!.add(listener)
      const cached = cache.get(id)
      // 订阅只读取任务快照，导航不修改进度或完成状态。 / Navigation subscribes to snapshots without changing task state.
      if (cached) listener(snapshot(cached))
      else listener({ rows: [], issues: [] })
      void discover(path, agent)
      return () => { listeners.get(id)?.delete(listener) }
    },
  }
}
