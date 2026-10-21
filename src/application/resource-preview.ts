import type { ResourcePreviewRequest, ResourcePreviewDocument, ResourcePreviewItem } from '../contracts/resource-preview'
import type { LibraryResource } from '../contracts/library'
import type { GatewayResult } from './ports/native-gateway'
import type { AdapterRegistry } from './ports/adapter-registry'
export function createResourcePreviewReader(adapters: AdapterRegistry, read: (request: ResourcePreviewRequest) => Promise<GatewayResult<ResourcePreviewDocument>>) {
  return async (request: ResourcePreviewRequest): Promise<ResourcePreviewDocument> => {
    const result = await read(request)
    if (!result.ok) throw Error(String(result.error.params.reason ?? result.error.code))
    let text = result.value.text
    if (request.kind === 'mcp') {
      const value = request.scope === 'library' ? JSON.parse(text).spec?.connection : adapters.get(request.agentId)?.previewMcp?.(text, request.name)
      if (value === undefined) throw Error('Configuration entry not found')
      text = JSON.stringify(value, null, 2)
    } else if (request.kind === 'plugin' && request.scope === 'library') {
      const meta = JSON.parse(text)
      text = JSON.stringify(meta.spec?.plugin ?? {}, null, 2)
    }
    const limit = 8000
    return { ...result.value, text: text.slice(0, limit), truncated: text.length > limit }
  }
}
export function libraryPreview(resource: LibraryResource): ResourcePreviewItem {
  const native = resource.previewPath ?? (resource.instructionFile ? resource.path : undefined)
  return { name: resource.name, kind: resource.kind, description: resource.description, version: resource.version, path: native ?? resource.path, identifier: resource.pluginIdentifier,
    metrics: resource.skillMetrics, tokens: resource.kind === 'instruction' ? resource.estimatedTokens : undefined,
    body: resource.preset ? `Agent: ${resource.preset.agentId}\nResources: ${resource.preset.resources.length}\n${resource.preset.resources.map(item => item.resourceId).join('\n')}` : undefined,
    revision: resource.checksum,
    source: resource.kind === 'preset' ? undefined : { resourceId: resource.id, path: native ?? resource.path, native: Boolean(native) },
    status: [['Access', resource.access === 'readOnly' ? 'Protected · Read-only' : undefined], ['Current status', resource.modified ? 'Modified' : undefined], ['Configuration path', native], ['Write mode', resource.kind === 'skill' ? resource.skillMode : undefined], ['Link target', resource.previewTarget]],
  }
}

export function nativePluginPreview(plugin: { name: string; identifier: string; filePath: string }, resources: readonly LibraryResource[]): ResourcePreviewItem {
  const resource = resources.find(item => item.kind === 'plugin' && item.pluginIdentifier === plugin.identifier)
  return { ...(resource ? libraryPreview(resource) : {}), name: plugin.name, kind: 'plugin', identifier: plugin.identifier, path: plugin.filePath }
}
