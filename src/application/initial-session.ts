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
  start(request: InitialSessionRequest): Promise<InitialSessionOutcome>
}

function normalizeProjectPath(path: string): string {
  return path.replace(/[\\/]+$/u, '') || '/'
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => { globalThis.setTimeout(resolve, milliseconds) })
}

export function createInitialSessionServices(adapters: AdapterRegistry, gateway: InitialSessionGateway): InitialSessionServices {
  return {
    async start(request) {
      const adapter = adapters.get(request.agentId)
      if (!adapter?.projectHistoryRequest || !adapter.interpretProjectHistory) return 'launchFailed'
      const hasSession = async () => {
        try {
          const snapshot = await gateway.readProjectHistory(adapter.projectHistoryRequest!)
          const target = normalizeProjectPath(request.path)
          return adapter.interpretProjectHistory!(snapshot).projects.some((project) => project.path && normalizeProjectPath(project.path) === target && project.sessionIds.length > 0)
        } catch {
          return false
        }
      }
      // 复用已有会话检查区分成功文案，不增加读取。Reuse this check for success copy without extra reads.
      if (await hasSession()) return 'existing'
      const launch = await gateway.launchInitialSession(request)
      if (!launch.ok) return 'launchFailed'
      const deadline = Date.now() + pollTimeoutMs
      while (Date.now() < deadline) {
        await delay(pollIntervalMs)
        if (await hasSession()) return 'ready'
      }
      return 'timeout'
    },
  }
}
