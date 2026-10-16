import type { AgentId } from '../domain/agent'
import type { PluginValidationInput, PluginValidationResult } from '../contracts/plugin-validation'
import type { AdapterRegistry } from './ports/adapter-registry'

// 调用方一次提供完整批次快照，验证不触发扫描或写入。 / Callers supply one batch snapshot; validation never scans or writes.
export function validatePluginAvailability(agentId: AgentId, input: PluginValidationInput, adapters: AdapterRegistry): PluginValidationResult {
  const adapter = adapters.get(agentId)
  if (!adapter?.validatePluginAvailability) throw new Error('Unsupported plugin validation adapter')
  return adapter.validatePluginAvailability(input)
}
