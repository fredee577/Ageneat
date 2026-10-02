import { useMemo } from 'react'
import { agentConfig } from '../../app/agent-config'
import { resolveAgentUi } from '../../application/agent-ui-policy'
import type { AgentInstallationState, AgentUiPage, AgentUiReader } from '../../contracts/agent-config'
import type { ExecutableAgentId } from '../../domain/agent'

export function useAgentUI<P extends AgentUiPage>(agentId: ExecutableAgentId, page: P, installation: AgentInstallationState = {}): AgentUiReader<P> {
  const { cli, desktop } = installation
  return useMemo(() => ({ get: (controlId) => resolveAgentUi(agentConfig, agentId, page, controlId, { cli, desktop }) }), [agentId, page, cli, desktop])
}
