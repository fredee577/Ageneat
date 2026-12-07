import type { AgentDiscoveryTarget } from '../../contracts/agent-discovery'
import rules from '../agent-discovery.json'
export const discovery: AgentDiscoveryTarget = { ...rules.piAgent, agentId: 'piAgent' }
export function parseDiscoveryVersion(_edition: 'cli' | 'desktop', output: string): string | null { return output.trim().match(/^v?(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/u)?.[1] ?? null }
