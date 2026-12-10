import type { AgentConfig, AgentResourceKind } from '../contracts/agent-config'
import type { ConfigurationScope } from '../contracts/project-write'
import type { AgentId } from '../domain/agent'

export function resourceCapability(config: AgentConfig, agentId: AgentId, scope: ConfigurationScope, kind: AgentResourceKind) {
  return agentId === 'agentsSharedSkills' ? (scope === 'user' && kind === 'skill' ? {} : undefined) : config.agents[agentId]?.resources[scope]?.[kind]
}
export function apiScopes(config: AgentConfig, agentId: AgentId): ConfigurationScope[] {
  if (agentId === 'agentsSharedSkills') return []
  return (['user', 'project'] as const).filter(scope => config.agents[agentId]?.apiConfiguration?.[scope] !== undefined)
}

export function managesResource(registry: import('./ports/adapter-registry').AdapterRegistry, agentId: AgentId, scope: ConfigurationScope, kind: AgentResourceKind): boolean {
  return registry.resourceCapability ? registry.resourceCapability(agentId, scope, kind) !== undefined : true
}

export function scopeImportRules(registry: import('./ports/adapter-registry').AdapterRegistry, agentId: AgentId, scope: ConfigurationScope, rules?: import('./project-auto-import').AutoImportRules): import('./project-auto-import').AutoImportRules | undefined {
  if (!rules) return undefined
  const skill = managesResource(registry, agentId, scope, 'skill')
  const mcp = managesResource(registry, agentId, scope, 'mcp')
  if (!skill && !mcp) return undefined
  return { paths: { skillRoot: skill ? rules.paths.skillRoot : '', mcpPaths: mcp ? rules.paths.mcpPaths : [] }, discover: scan => {
    const result = rules.discover(scan)
    return { candidates: result.candidates.filter(row => managesResource(registry, agentId, scope, row.kind)), issues: result.issues.filter(row => row.kind !== 'skill' && row.kind !== 'mcp' || managesResource(registry, agentId, scope, row.kind)) }
  } }
}
