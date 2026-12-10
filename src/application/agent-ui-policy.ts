import { executableAgentIds, type ExecutableAgentId } from '../domain/agent'
import { agentLinkIds, agentResourceKinds, agentUiControls, type AgentConfig, type AgentInstallationState, type AgentUiControl, type AgentUiPage, type AgentUiState } from '../contracts/agent-config'

function invalid(path: string): never {
  throw new Error(`Invalid agent-config: ${path}`)
}
function record(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return invalid(path)
  return value as Record<string, unknown>
}
function keys(value: Record<string, unknown>, allowed: readonly string[], path: string) {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) invalid(`${path}.${key}`)
}
function text(value: unknown, path: string) {
  if (typeof value !== 'string' || !value.trim()) invalid(path)
}
function rule(value: unknown, path: string) {
  const item = record(value, path)
  keys(item, ['availability', 'reason', 'when'], path)
  if (item.availability !== 'disabled' && item.availability !== 'hidden') invalid(`${path}.availability`)
  if ('reason' in item) text(item.reason, `${path}.reason`)
  if ('when' in item && item.when !== 'desktopInstalled') invalid(`${path}.when`)
}

export function parseAgentConfig(value: unknown): AgentConfig {
  const root = record(value, 'root')
  keys(root, ['schemaVersion', 'agents'], 'root')
  if (root.schemaVersion !== 2) invalid('schemaVersion')
  const agents = record(root.agents, 'agents')
  keys(agents, executableAgentIds, 'agents')
  for (const [agentId, value] of Object.entries(agents)) {
    const path = `agents.${agentId}`
    const agent = record(value, path)
    keys(agent, ['info', 'resources', 'apiConfiguration', 'ui', 'links'], path)
    const info = record(agent.info, `${path}.info`)
    keys(info, ['name', 'logo', 'editions'], `${path}.info`)
    text(info.name, `${path}.info.name`)
    text(info.logo, `${path}.info.logo`)
    if (!Array.isArray(info.editions) || !info.editions.length || info.editions.some((edition) => edition !== 'cli' && edition !== 'desktop') || new Set(info.editions).size !== info.editions.length) invalid(`${path}.info.editions`)
    const scopes = record(agent.resources, `${path}.resources`)
    keys(scopes, ['user', 'project'], `${path}.resources`)
    for (const [scope, value] of Object.entries(scopes)) {
      const scopePath = `${path}.resources.${scope}`
      const resources = record(value, scopePath)
      keys(resources, agentResourceKinds, scopePath)
      for (const [kind, value] of Object.entries(resources)) {
        const entryPath = `${scopePath}.${kind}`
        const item = record(value, entryPath)
        keys(item, kind === 'plugin' ? ['children'] : [], entryPath)
        if ('children' in item) {
          const children = record(item.children, `${entryPath}.children`)
          keys(children, ['toggle'], `${entryPath}.children`)
          if (typeof children.toggle !== 'boolean') invalid(`${entryPath}.children.toggle`)
        }
      }
    }
    if ('apiConfiguration' in agent) {
      const api = record(agent.apiConfiguration, `${path}.apiConfiguration`)
      keys(api, ['user', 'project'], `${path}.apiConfiguration`)
      for (const [scope, value] of Object.entries(api)) keys(record(value, `${path}.apiConfiguration.${scope}`), [], `${path}.apiConfiguration.${scope}`)
    }
    if ('links' in agent) {
      if (!Array.isArray(agent.links)) invalid(`${path}.links`)
      const seen = new Set<string>()
      for (const [index, value] of (agent.links as unknown[]).entries()) {
        const linkPath = `${path}.links.${index}`
        const link = record(value, linkPath)
        keys(link, ['id', 'url'], linkPath)
        if (!(agentLinkIds as readonly unknown[]).includes(link.id) || seen.has(String(link.id))) invalid(`${linkPath}.id`)
        seen.add(String(link.id))
        text(link.url, `${linkPath}.url`)
        try {
          const url = new URL(link.url as string)
          if (url.protocol !== 'https:' || url.username || url.password) invalid(`${linkPath}.url`)
        } catch { invalid(`${linkPath}.url`) }
      }
    }
    if ('ui' in agent) {
      const pages = record(agent.ui, `${path}.ui`)
      keys(pages, Object.keys(agentUiControls), `${path}.ui`)
      for (const [page, value] of Object.entries(pages)) {
        const controls = record(value, `${path}.ui.${page}`)
        keys(controls, agentUiControls[page as AgentUiPage], `${path}.ui.${page}`)
        for (const [id, value] of Object.entries(controls)) rule(value, `${path}.ui.${page}.${id}`)
      }
    }
  }
  return value as AgentConfig
}

export function resolveAgentUi<P extends AgentUiPage>(
  config: AgentConfig,
  agentId: ExecutableAgentId,
  page: P,
  controlId: AgentUiControl<P>,
  installation: AgentInstallationState = {},
): AgentUiState {
  if (!executableAgentIds.includes(agentId) || !Object.hasOwn(agentUiControls, page)) invalid(`ui.${agentId}.${page}`)
  if (!(agentUiControls[page] as readonly string[]).includes(controlId)) invalid(`ui.${page}.${controlId}`)
  const rule = config.agents[agentId]?.ui?.[page]?.[controlId]
  // 仅计算配置限制，不替代 Adapter 能力、忙碌状态或执行权限校验。 / Resolve configuration restrictions only, not capabilities, busy state or execution authorization.
  if (!rule || (rule.when === 'desktopInstalled' && installation.desktop !== true)) return { visible: true, disabled: false }
  return { visible: rule.availability !== 'hidden', disabled: true, ...(rule.reason === undefined ? {} : { reason: rule.reason }) }
}
