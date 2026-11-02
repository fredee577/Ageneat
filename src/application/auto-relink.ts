import type { AgentId } from '../domain/agent'
import type { AutoRelinkRequest, RelinkedSkill } from '../contracts/auto-relink'
import type { ResourcePolicies } from '../contracts/resource-policy'
import type { ResourceDiscovery } from './resource-discovery'
import type { GatewayResult } from './ports/native-gateway'
import { resolveResourcePolicy } from './resource-policy'

export function createAutoRelink(discovery: Pick<ResourceDiscovery, 'scan' | 'updateLinks' | 'invalidate'>, apply: (request: AutoRelinkRequest) => Promise<GatewayResult<RelinkedSkill[]>>, enabled: () => boolean, policies: ResourcePolicies, userScope = false) {
  return { async run(path: string, agentId: AgentId): Promise<GatewayResult<number>> {
    if (!enabled()) return { ok: true, value: 0 }
    const found = await discovery.scan(path, agentId)
    if (!found.ok) return found
    const candidates = found.value.skills.flatMap(skill => {
      const expectedLink = found.value.linkTargets?.[skill.path]
      const policy = resolveResourcePolicy({ agentId, kind: 'skill', resourceId: `skill:${skill.name}` }, policies)
      return !skill.error && skill.target && expectedLink !== undefined && policy.scan && policy.access !== 'readOnly'
        ? [{ name: skill.name, path: skill.path, expectedTarget: skill.target, expectedLink }] : []
    })
    if (!enabled()) return { ok: true, value: 0 }
    // 后端按当前 Library 筛选目标并复核；结果直接更新发现缓存，不重扫目录。 / Backend validates current Library targets; patch discovery without rescanning.
    const result = await apply({ path, agentId, userScope, candidates })
    if (!result.ok) { discovery.invalidate(path, agentId); return result }
    await discovery.updateLinks(path, agentId, result.value)
    return { ok: true, value: result.value.length }
  } }
}
