import { managesResource } from './agent-capabilities'
import type { AgentId } from '../domain/agent'
import type { ScanReport } from '../contracts/scan-result'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
import type { UserPluginOverview } from './user-plugin'
import { resolvePluginImportSource } from './plugin-scan'
import { resolveResourcePolicy } from './resource-policy'

export type PluginAutoImportStatus = 'importing' | 'added' | 'failed'
export type PluginAutoImportState = Record<string, PluginAutoImportStatus>
export function createUserPluginAutoImport(adapters: AdapterRegistry, gateway: NativeGateway, policies: ResourcePolicies) {
  let enabled = false
  let queue = Promise.resolve()
  const attempts = new Set<string>()
  const pending = new Set<string>()
  const latest = new Map<AgentId, { report: ScanReport; overview: UserPluginOverview }>()
  const states = new Map<AgentId, PluginAutoImportState>()
  const listeners = new Map<AgentId, Set<(state: PluginAutoImportState) => void>>()
  const update = (agent: AgentId, identifier: string, status: PluginAutoImportStatus) => {
    const state = { ...states.get(agent), [identifier]: status }
    states.set(agent, state)
    listeners.get(agent)?.forEach(listener => listener({ ...state }))
  }
  async function perform(report: ScanReport, overview: UserPluginOverview) {
    const adapter = adapters.get(report.agentId)
    if (!managesResource(adapters, report.agentId, 'user', 'plugin') || !enabled || !adapter?.pluginLibraryResourceId || !gateway.importLibraryOnly) return
    const ignored = await gateway.readAutoImportIgnoredResources?.()
    if (ignored && !ignored.ok) return
    const ignoredIds = new Set(ignored?.ok ? ignored.value : [])
    for (const resource of report.resources) {
      if (!enabled) break
      if (resource.kind !== 'plugin') continue
      let identifier: string | undefined
      try {
        const intent = adapter.createResourceOrganizePreparationRequest({ ...report, resources: [resource] }, ['plugin'], 'libraryOnly')
        const source = intent.plugins[0]
        if (!source) continue
        identifier = source.identifier
        const plugin = overview.plugins.find(item => item.identifier === identifier)
        const policy = resolveResourcePolicy({ agentId: report.agentId, scope: 'user', kind: 'plugin', resourceId: `plugin:${identifier}` }, policies)
        if (!plugin || plugin.readOnly || !plugin.validation.passed || !policy.scan || !policy.import || policy.access === 'readOnly') continue
        const id = adapter.pluginLibraryResourceId(source.name, identifier)
        if (ignoredIds.has(id)) continue
        const attempt = `${id}:${plugin.hash}`
        if (attempts.has(attempt)) continue
        const library = await gateway.readLibrary!()
        if (!library.ok) { update(report.agentId, identifier, 'failed'); continue }
        if (library.value.resources.some(item => item.id === id)) continue
        if (!enabled) break
        // 仅 New 读取完整来源；配置未变的失败不因页面切换反复重试。 / Deep-read only New; navigation never retries unchanged failures.
        attempts.add(attempt)
        update(report.agentId, identifier, 'importing')
        const candidate = await resolvePluginImportSource(adapters, gateway, report, resource)
        if (candidate.libraryResourceId !== id || candidate.identifier !== identifier) throw Error('Source changed')
        if (!enabled) {
          attempts.delete(attempt)
          const state = { ...states.get(report.agentId) }
          delete state[identifier]
          states.set(report.agentId, state)
          listeners.get(report.agentId)?.forEach(listener => listener({ ...state }))
          break
        }
        const current = await gateway.readLibrary!()
        if (!current.ok) throw current.error
        if (current.value.resources.some(item => item.id === id)) { update(report.agentId, identifier, 'added'); continue }
        const imported = await gateway.importLibraryOnly({ kind: 'plugin', candidate: { ...candidate, tags: [] } })
        update(report.agentId, identifier, imported.ok ? 'added' : 'failed')
      } catch { if (identifier) update(report.agentId, identifier, 'failed') }
    }
  }
  const discover = (report: ScanReport, overview: UserPluginOverview) => {
    latest.set(report.agentId, { report, overview })
    if (!enabled) return queue
    const key = JSON.stringify([report.agentId, overview.plugins.map(item => [item.identifier, item.hash])])
    if (pending.has(key)) return queue
    pending.add(key)
    // 应用持有队列，订阅退出不取消任务。 / Application owns the queue independently of view subscriptions.
    queue = queue.then(() => perform(report, overview)).catch(() => {}).finally(() => { pending.delete(key) })
    return queue
  }
  return {
    discover,
    reset() {
      attempts.clear()
      states.forEach((state, agent) => {
        const active = Object.fromEntries(Object.entries(state).filter(([, status]) => status === 'importing'))
        states.set(agent, active)
        listeners.get(agent)?.forEach(listener => listener({ ...active }))
      })
    },
    setEnabled(value: boolean) {
      if (enabled === value) return
      enabled = value
      if (enabled) latest.forEach(item => { void discover(item.report, item.overview) })
    },
    subscribe(agent: AgentId, listener: (state: PluginAutoImportState) => void) {
      let group = listeners.get(agent)
      if (!group) { group = new Set(); listeners.set(agent, group) }
      group.add(listener)
      listener({ ...states.get(agent) })
      return () => { group.delete(listener) }
    },
  }
}
