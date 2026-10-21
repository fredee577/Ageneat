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
export interface ResourcePreviewDocument { text: string; target?: string; truncated: boolean }
export interface ResourcePreviewItem {
  name: string
  kind: LibraryResource['kind']
  description?: string
  path?: string
  version?: string
  identifier?: string
  metrics?: LibraryResource['skillMetrics']
  tokens?: number
  body?: string
  status?: Array<[string, string | undefined]>
  source?: { path: string; resourceId: string; native?: boolean }
  revision?: string
}
