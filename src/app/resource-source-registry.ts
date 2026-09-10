import { SharedSkillSourceAdapter } from '../adapters/shared-skill-source/adapter'
import type { ResourceSourceAdapter } from '../application/ports/resource-source-adapter'

export class ResourceSourceRegistry {
  private readonly adapters = new Map<ResourceSourceAdapter['sourceId'], ResourceSourceAdapter>()

  register(adapter: ResourceSourceAdapter): void {
    this.adapters.set(adapter.sourceId, adapter)
  }

  get(sourceId: ResourceSourceAdapter['sourceId']): ResourceSourceAdapter | undefined {
    return this.adapters.get(sourceId)
  }
}

export function createResourceSourceRegistry(): ResourceSourceRegistry {
  const registry = new ResourceSourceRegistry()
  registry.register(new SharedSkillSourceAdapter())
  return registry
}
