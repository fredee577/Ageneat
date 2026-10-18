import type { InitialSessionOutcome, InitialSessionRequest } from '../contracts/initial-session'
import type { ProjectHistoryRequest, ProjectHistorySnapshot } from '../contracts/project-discovery'
import type { GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'

const pollIntervalMs = 500
const pollTimeoutMs = 10_000

export interface InitialSessionGateway {
  launchInitialSession(request: InitialSessionRequest): Promise<GatewayResult<void>>
  readProjectHistory(request: ProjectHistoryRequest): Promise<ProjectHistorySnapshot>
}

export interface InitialSessionServices {
  hasHistory(request: InitialSessionRequest): Promise<GatewayResult<boolean>>
  start(request: InitialSessionRequest): Promise<InitialSessionOutcome>
}

function normalizeProjectPath(path: string): string {
  return path.replace(/[\\/]+$/u, '') || '/'
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => { globalThis.setTimeout(resolve, milliseconds) })
}

export function createInitialSessionServices(adapters: AdapterRegistry, gateway: InitialSessionGateway): InitialSessionServices {
  const hasHistory = async (request: InitialSessionRequest): Promise<GatewayResult<boolean>> => {
    const adapter = adapters.get(request.agentId)
    if (!adapter?.projectHistoryRequest || !adapter.interpretProjectHistory) return { ok: false, error: { code: 'unsupported', params: {} } }
    try {
      const snapshot = await gateway.readProjectHistory(adapter.projectHistoryRequest)
      const history = adapter.interpretProjectHistory(snapshot)
      const target = normalizeProjectPath(request.path)
      const found = history.projects.some(project => project.path && normalizeProjectPath(project.path) === target && project.sessionIds.length > 0)
      if (found) return { ok: true, value: true }
      if (snapshot.incomplete || history.incomplete) throw new Error('Incomplete history')
      return { ok: true, value: false }
    } catch { return { ok: false, error: { code: 'operationFailed', params: { reason: 'historyReadFailed' } } } }
  }
  return {
    hasHistory,
    async start(request) {
      // 启动前再次检查，避免确认期间已创建会话而重复拉起。 / Recheck before launch to avoid a session created during confirmation.
      const existing = await hasHistory(request)
      if (!existing.ok) return 'launchFailed'
      if (existing.value) return 'existing'
      const launch = await gateway.launchInitialSession(request)
      if (!launch.ok) return 'launchFailed'
      const deadline = Date.now() + pollTimeoutMs
      while (Date.now() < deadline) {
        await delay(pollIntervalMs)
        const history = await hasHistory(request)
        if (history.ok && history.value) return 'ready'
      }
      return 'timeout'
    },
  }
}
