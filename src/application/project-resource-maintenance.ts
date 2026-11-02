import type { AgentId } from '../domain/agent'
import type { GatewayResult } from './ports/native-gateway'
import type { ProjectAutoImportServices } from './project-auto-import'

// 项目纳管统一顺序，合并同项目的重复请求。 / Share adoption ordering and coalesce repeated requests for the same project.
export function createProjectResourceMaintenance(
  importer: Pick<ProjectAutoImportServices, 'setEnabled' | 'run' | 'invalidate'>,
  manager: { run(path: string, agent: AgentId): Promise<GatewayResult<number>> },
  settings: () => { autoImport: boolean; autoManage: boolean; autoRelink?: boolean },
  discover?: (path: string, agent: AgentId) => Promise<unknown>,
  relinker?: { run(path: string, agent: AgentId): Promise<GatewayResult<number>> },
) {
  const pending = new Map<string, Promise<GatewayResult<number>>>()
  let round = 0
  async function execute(path: string, agent: AgentId, generation: number): Promise<GatewayResult<number>> {
    try {
      await discover?.(path, agent)
      importer.setEnabled(settings().autoImport)
      await importer.run(path, agent)
      if (generation !== round) return { ok: true, value: 0 }
      if (settings().autoRelink && relinker) {
        const result = await relinker.run(path, agent)
        if (!result.ok) return result
      }
      if (generation !== round || !settings().autoManage) return { ok: true, value: 0 }
      return await manager.run(path, agent)
    } catch { return { ok: false, error: { code: 'operationFailed', params: { reason: 'autoManageFailed' } } } }
  }
  return {
    // 一轮列表内保留执行结果（含失败），只有重新加载列表才重置。 / Retain results, including failures, until the list starts a new round.
    reset() { round++; pending.clear(); importer.invalidate() },
    run(path: string, agent: AgentId) {
    const key = JSON.stringify([agent, path])
    let operation = pending.get(key)
    if (!operation) {
      operation = execute(path, agent, round)
      pending.set(key, operation)
    }
    return operation
  } }
}
