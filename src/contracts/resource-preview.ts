import type { AgentId } from '../domain/agent'
import type { LibraryResource } from './library'
export interface ResourcePreviewRequest {
  scope: 'library' | 'project' | 'user'
  agentId: AgentId
  projectPath: string
  path: string
  kind: LibraryResource['kind']
  resourceId: string
  name: string
}
export interface ResourcePreviewDocument { tokens?: number; text: string; target?: string; truncated: boolean }
export interface ResourcePreviewItem {
  libraryResourceId?: string
  resourceId?: string
  name: string
  kind: LibraryResource['kind']
  description?: string
  path?: string
  version?: string
  resourceType?: 'package' | 'extension'
  identifier?: string
  metrics?: LibraryResource['skillMetrics']
  tokens?: number
  preset?: { agent: string; note?: string; resources: Array<{ id: string; kind: string; name: string }> }
  body?: string
  status?: { path?: string; writeMode?: 'copy' | 'symlink' | 'link'; linkTarget?: string }
  source?: { path: string; resourceId: string; native?: boolean }
  revision?: string
}

export type ResourcePreviewRevealRequest = Pick<ResourcePreviewRequest, 'path' | 'scope' | 'projectPath'>

export type ResourcePreviewInformation = Pick<ResourcePreviewItem, 'libraryResourceId' | 'name' | 'kind' | 'description' | 'path' | 'version' | 'resourceType' | 'identifier' | 'metrics' | 'tokens' | 'body' | 'preset' | 'status'>
export type ResourcePreviewLocation = Pick<ResourcePreviewRequest, 'agentId' | 'scope' | 'projectPath'>
export interface ResourcePreviewContent {
  information: ResourcePreviewInformation
  document?: ResourcePreviewDocument
  error?: string
}
