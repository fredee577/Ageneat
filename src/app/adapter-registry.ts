import { PiAdapter } from '../adapters/pi/adapter'
import { CodexAdapter } from '../adapters/codex/adapter'
import type { AgentAdapter } from '../application/ports/agent-adapter'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import type { AgentId } from '../domain/agent'

export class AdapterRegistry {
  private readonly adapters = new Map<AgentId, AgentAdapter>()

  register(adapter: AgentAdapter): void {
    this.adapters.set(adapter.agentId, adapter)
  }

  get(agentId: AgentId): AgentAdapter | undefined {
    return this.adapters.get(agentId)
  }

  has(agentId: AgentId): boolean {
    return this.adapters.has(agentId)
  }
}

export function createAdapterRegistry(): AdapterRegistry {
  const registry = new AdapterRegistry()
  registry.register(new ClaudeAdapter())
  registry.register(new CodexAdapter())
  registry.register(new PiAdapter())
  return registry
}

/** 扫描与整理共享同一组已支持 Adapter，避免扫描结果无法进入后续流程。 / Scan and organize use the same supported adapters so a discovered resource can enter its workflow. */
export function createScanAdapterRegistry(): AdapterRegistry {
  return createAdapterRegistry()
}
