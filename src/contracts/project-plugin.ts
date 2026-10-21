import type { AgentId } from '../domain/agent'
import type { ProjectFile } from './project-write'
export interface ProjectPlugin { managed?: boolean; identifier: string; name: string; enabled: boolean | null; filePath: string; hash: string }
export interface ProjectPluginWrite { path: string; agentId: AgentId; identifier: string; enabled: boolean; expectedHash: string; file: ProjectFile }
