import { agentConfig } from './agent-config'
import { resourceCapability, apiScopes } from '../application/agent-capabilities'
import type { AgentConfig, AgentResourceKind } from '../contracts/agent-config'
import type { ConfigurationScope } from '../contracts/project-write'
import { PiAdapter } from '../adapters/pi/adapter'
import { CodexAdapter } from '../adapters/codex/adapter'
import type { AgentAdapter } from '../application/ports/agent-adapter'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import type { AgentId } from '../domain/agent'

export class AdapterRegistry {
  private readonly adapters = new Map<AgentId, AgentAdapter>()

  constructor(private readonly config: AgentConfig = agentConfig) {}

  resourceCapability(agentId: AgentId, scope: ConfigurationScope, kind: AgentResourceKind) {
    return resourceCapability(this.config, agentId, scope, kind)
  }

  register(adapter: AgentAdapter): void {
    for (const scope of ['user', 'project'] as const) {
      const imports = scope === 'user' ? adapter.userImportPaths : adapter.projectImportPaths
      for (const kind of ['instruction', 'skill', 'plugin', 'mcp'] as const) {
        if (!this.resourceCapability(adapter.agentId, scope, kind)) continue
        const implemented = kind === 'instruction' ? adapter.instructionTypes?.some(type => type.targets[scope])
          : kind === 'plugin' ? adapter.projectPlugins && adapter.toggleProjectPlugin && (scope === 'project' || adapter.validatePluginAvailability)
          : adapter.discoverProjectImports && (kind === 'skill' ? imports?.skillRoot : imports?.mcpPaths.length)
        if (!implemented) throw new Error(`Missing resource adapter: ${adapter.agentId}.${scope}.${kind}`)
      }
      if (this.resourceCapability(adapter.agentId, scope, 'plugin')?.children && !adapter.pluginChildren) throw new Error(`Missing plugin children adapter: ${adapter.agentId}`)
    }
    const scopes = apiScopes(this.config, adapter.agentId)
    if (scopes.length && !adapter.apiConfiguration) throw new Error(`Missing API adapter: ${adapter.agentId}`)
    // 作用域只来自统一配置；原生转换仍交给 Adapter。 / Scope has one source; native conversion stays in the adapter.
    if (adapter.apiConfiguration) {
      const native = adapter.apiConfiguration
      Object.defineProperty(adapter, 'apiConfiguration', { configurable: true, value: {
        ...native, supportedScopes: scopes,
        resolve(input: import('../contracts/api-configuration').ApiConfigurationInput) {
          if (!scopes.includes(input.scope)) throw new Error('unsupported')
          return native.resolve(input)
        },
      } })
    }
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
