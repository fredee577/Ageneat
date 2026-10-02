import type { AgentDiscoveryTarget } from '../../contracts/agent-discovery'
import rules from '../agent-discovery.json'

export const discovery: AgentDiscoveryTarget = { ...rules.claude, agentId: 'claude' }

export function parseDiscoveryVersion(_edition: 'cli' | 'desktop', output: string): string | null {
  return output.match(/(?:^|[^\w])v?(\d+\.\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?)/)?.[1] ?? null
}
