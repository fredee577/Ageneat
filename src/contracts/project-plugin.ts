import type { AgentId } from '../domain/agent'
import type { ProjectFile } from './project-write'
// Adapter 提供资源形态，界面不解析来源标识。 / Adapters provide resource types; UI does not interpret source identifiers.
export interface ProjectPlugin { resourceType?: 'package' | 'extension'; managed?: boolean; identifier: string; name: string; enabled: boolean | null; filePath: string; hash: string }
export interface ProjectPluginWrite { filters?: Record<string, string[]>; path: string; agentId: AgentId; identifier: string; enabled: boolean; expectedHash: string; file: ProjectFile }

export interface PluginPathContext { home?: string; projectPath?: string }
