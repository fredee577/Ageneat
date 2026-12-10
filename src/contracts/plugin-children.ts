import type { AgentId } from '../domain/agent'
import type { ProjectPlugin } from './project-plugin'
import type { ProjectFile } from './project-write'
import type { LibraryFileNode } from './library'

export interface PluginScope { agentId: AgentId; projectPath?: string }
export interface PluginInventoryRequest extends PluginScope { path: string }
export interface PluginInventory { path: string; nodes: LibraryFileNode[]; manifests: Record<string, string>; incomplete: boolean }
export interface PluginChild { field: string; path: string; name: string; enabled: boolean; selected?: boolean }
export interface PluginChildren { enabled: boolean; editable: boolean; children: PluginChild[]; incomplete: boolean }
export interface PluginChildrenAdapter {
  source(identifier: string, home: string, projectPath?: string): string
  read(file: ProjectFile, plugin: ProjectPlugin, inventory: PluginInventory): PluginChildren
  master(file: ProjectFile, plugin: ProjectPlugin, inventory: PluginInventory, enabled: boolean): { file: ProjectFile; filters?: Record<string, string[]> }
  change(file: ProjectFile, plugin: ProjectPlugin, children: PluginChild[], child: PluginChild, enabled: boolean): { file: ProjectFile; filters: Record<string, string[]> }
}
