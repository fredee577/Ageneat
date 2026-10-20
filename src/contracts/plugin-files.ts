import type { AgentId } from '../domain/agent'
import type { LibraryFileNode } from './library'
export interface PluginSource { agentId: AgentId; identifier: string }
export interface PluginComponent { label: string; count: number }
export interface PluginFiles { path: string; nodes: LibraryFileNode[]; components?: PluginComponent[] }
