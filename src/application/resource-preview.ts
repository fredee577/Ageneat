import { resolveProjectPath } from '../domain/project-path'
import { presetAgent } from '../domain/preset-scope'
import type { ProjectFile } from '../contracts/project-write'
import type { ReadPluginSource } from './plugin-library-identity'
import { estimateTokensFromBytes } from '../domain/token-estimate'
import type { LocalFileReference } from '../contracts/local-file-action'
import type { ResourcePreviewRequest, ResourcePreviewDocument, ResourcePreviewItem, ResourcePreviewRevealRequest, ResourcePreviewInformation, ResourcePreviewContent, ResourcePreviewLocation } from '../contracts/resource-preview'
import type { LibraryResource, LibraryCatalog } from '../contracts/library'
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
    return { ...result.value, ...(request.kind === 'instruction' ? { tokens: estimateTokensFromBytes(new TextEncoder().encode(text).length) } : {}), text: text.slice(0, limit), truncated: result.value.truncated || text.length > limit }
  }
}
export function libraryPreview(resource: LibraryResource): ResourcePreviewItem {
  const native = resource.previewPath ?? (resource.instructionFile ? resource.path : undefined)
  return { resourceId: resource.id, name: resource.name, kind: resource.kind, description: resource.description, version: resource.version, path: native ?? resource.path, identifier: resource.pluginIdentifier,
    metrics: resource.skillMetrics, tokens: resource.kind === 'instruction' ? resource.estimatedTokens : undefined,
    preset: resource.preset ? { agent: presetAgent(resource.preset), note: resource.preset.note ?? '', resources: resource.preset.resources.map(item => ({ id: item.resourceId, kind: item.resourceId.split('/')[0], name: item.resourceId.split('/').at(-1) ?? item.resourceId })) } : undefined,
    revision: resource.checksum,
    source: resource.kind === 'preset' ? undefined : { resourceId: resource.id, path: native ?? resource.path, native: Boolean(native) },
    status: resource.kind === 'preset' ? undefined : { path: native, ...(resource.kind === 'skill' ? { writeMode: resource.skillMode, linkTarget: resource.skillMode === 'symlink' ? resource.previewTarget : undefined } : {}) },
  }
}

export function nativeInstructionPreview(name: string, path: string | undefined, file?: ProjectFile | null): ResourcePreviewItem {
  // 新建草稿没有磁盘实体，不能发起原生文件读取。 / New drafts have no on-disk file to read.
  path ??= file?.path
  const exists = Boolean(path) && file?.hash != null
  return { name, kind: 'instruction', path, status: { path },
    source: exists && path ? { path, resourceId: `nativeInstruction/${path}`, native: true } : undefined,
    body: file?.bytes ? new TextDecoder().decode(new Uint8Array(file.bytes)) : undefined,
    revision: file?.hash ?? undefined }
}

export function nativePluginPreview(plugin: { name: string; identifier: string; filePath: string; resourceType?: 'package' | 'extension' }, resources: readonly LibraryResource[]): ResourcePreviewItem {
  const resource = resources.find(item => item.kind === 'plugin' && item.pluginIdentifier === plugin.identifier)
  return { ...(resource ? libraryPreview(resource) : {}), name: plugin.name, kind: 'plugin', resourceType: plugin.resourceType, identifier: plugin.identifier, path: undefined, status: { path: undefined } }
}

export function createResourcePreviewRevealer(reveal: (reference: LocalFileReference) => Promise<GatewayResult<void>>) {
  return (request: ResourcePreviewRevealRequest): Promise<GatewayResult<void>> => {
    // 项目相对路径基于项目目录定位，最终访问仍由原生边界校验。 / Resolve project-relative paths; native boundaries still validate access.
    const path = request.scope === 'project' ? resolveProjectPath(request.projectPath, request.path) : request.path
    return reveal({ boundary: request.scope === 'library' ? 'ageneatLibrary' : request.scope === 'project' ? 'projectFolder' : 'userScan', path })
  }
}

function previewLibraryResource(item: ResourcePreviewItem, resources: readonly LibraryResource[]) {
  const id = item.resourceId ?? item.source?.resourceId
  return resources.find(resource => resource.kind === item.kind && (item.kind === 'plugin' && item.identifier ? resource.pluginIdentifier === item.identifier : Boolean(id) && resource.id === id))
}

export function resourcePreviewInformation(item: ResourcePreviewItem, resources: readonly LibraryResource[] = []): ResourcePreviewInformation {
  const resource = previewLibraryResource(item, resources)
  // 未入库的原生文件不采信页面零散补充的元数据，缺失信息统一留空。 / Uncatalogued native files never inherit page-specific metadata.
  const base = resource ? libraryPreview({ ...resource, previewPath: undefined, instructionFile: undefined }) : item.source?.native
    ? { name: item.kind === 'instruction' ? item.source.path.split(/[\\/]/).at(-1) ?? item.name : item.name, kind: item.kind, path: item.source.path, identifier: item.identifier, body: item.body } as ResourcePreviewInformation
    : item
  return { libraryResourceId: resource?.id, name: base.name, kind: base.kind, description: base.description, path: base.path, version: base.version, resourceType: item.resourceType ?? base.resourceType, identifier: base.identifier, metrics: base.metrics,
    preset: base.preset ? { ...base.preset, resources: base.preset.resources.map(entry => ({ ...entry, name: resources.find(resource => resource.id === entry.id)?.name ?? entry.name })) } : undefined,
    tokens: base.kind === 'instruction' && base.body !== undefined ? estimateTokensFromBytes(new TextEncoder().encode(base.body).length) : base.tokens, body: base.body }
}

export function createResourcePreviewLoader(loadCatalog: () => Promise<GatewayResult<LibraryCatalog>>, read: (request: ResourcePreviewRequest) => Promise<ResourcePreviewDocument>, readPluginSource?: ReadPluginSource, resolvePluginPath?: (item: ResourcePreviewItem, location: ResourcePreviewLocation) => Promise<string | undefined>) {
  return async (item: ResourcePreviewItem, location: ResourcePreviewLocation): Promise<ResourcePreviewContent> => {
    const catalog = await loadCatalog()
    if (!catalog.ok) throw new Error(catalog.error.code)
    let resources = catalog.value.resources
    if (item.kind === 'plugin' && readPluginSource) {
      const results = await Promise.allSettled(resources.map(async resource => {
        if (resource.kind !== 'plugin' || resource.access === 'readOnly' || resource.pluginIdentifier) return resource
        const source = await readPluginSource(resource.id, resource.path)
        if (!source.ok) throw new Error(source.error.code)
        return { ...resource, pluginIdentifier: source.value.agentId === location.agentId ? source.value.identifier : undefined }
      }))
      resources = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
      // 已匹配的插件不受其他插件损坏影响；未匹配且读取失败时仍明确报错。 / Unrelated failures never block a match; failed lookups remain explicit.
      const failed = results.find(result => result.status === 'rejected')
      if (!previewLibraryResource(item, resources) && failed?.status === 'rejected') throw failed.reason
    }
    const information = resourcePreviewInformation(item, resources)
    if (item.kind === 'plugin' && resolvePluginPath) {
      const path = await resolvePluginPath(item, location)
      information.path = path
      information.status = { path }
    }
    const resource = previewLibraryResource(item, resources)
    const source = item.source ?? (resource ? libraryPreview(resource).source : undefined)
    if (!source) return { information }
    try {
      // 只发送执行契约字段，界面的 revision 等刷新标记不得透传。 / Send contract fields only, never UI revision markers.
      const document = await read({ agentId: location.agentId, projectPath: location.projectPath, scope: source.native ? location.scope : 'library', path: source.path, resourceId: source.resourceId, kind: item.kind, name: item.name })
      information.body = document.text
      // 原生指令是完整文件，不能借用某个 Library 模块的描述或 token。 / Native instructions are whole files, not individual Library modules.
      if (item.kind === 'instruction' && source.native) information.tokens = document.tokens ?? estimateTokensFromBytes(new TextEncoder().encode(document.text).length)
      return { information, document }
    } catch (error) {
      return { information, error: error instanceof Error ? error.message : 'readFailed' }
    }
  }
}

// 各作用域共享字段规则，不接收页面自定义展示标签。 / Share field rules across scopes, without page-defined labels.
export function resourcePreviewStatusFields(item: ResourcePreviewItem, document?: ResourcePreviewDocument): Array<['configurationPath' | 'writeMode' | 'linkTarget', string | undefined]> {
  if (item.kind === 'preset') return []
  const fields: Array<['configurationPath' | 'writeMode' | 'linkTarget', string | undefined]> = [['configurationPath', item.status?.path ?? (item.source?.native ? item.source.path : undefined)]]
  if (item.kind === 'skill') {
    const mode = item.status?.writeMode ?? (document ? document.target ? 'link' : 'copy' : undefined)
    const linked = mode === 'link' || mode === 'symlink'
    fields.push(['writeMode', linked ? 'link' : mode])
    if (linked) fields.push(['linkTarget', document?.target ?? item.status?.linkTarget])
  }
  return fields
}


// 仅隐藏 Instruction 资源元数据，不修改源文件。 / Hide Instruction resource metadata without changing source files.
export function resourcePreviewBody(kind: ResourcePreviewItem['kind'], text?: string): string | undefined {
  if (kind !== 'instruction' || !text) return text
  const header = text.match(/^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)
  if (!header || !/^type:[ \t]*(?:instruction|"instruction"|'instruction')[ \t]*\r?$/m.test(header[1]) || !/^resourceId:[ \t]*["']?instruction\//m.test(header[1])) return text
  return text.slice(header[0].length).replace(/^(?:[ \t]*\r?\n)+/, '')
}
