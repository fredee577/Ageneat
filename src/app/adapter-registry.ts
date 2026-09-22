import { CodexCliAdapter } from '../adapters/codex-cli/adapter'
import type { AgentAdapter } from '../application/ports/agent-adapter'
import { ClaudeCliAdapter } from '../adapters/claude-cli/adapter'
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
  registry.register(new ClaudeCliAdapter())
  return registry
}

/** 扫描注册独立组装，保留原整理注册范围。 / Assemble scan registration without expanding organization support. */
export function createScanAdapterRegistry(): AdapterRegistry {
  const registry = createAdapterRegistry()
  registry.register(new CodexCliAdapter())
  return registry
}
