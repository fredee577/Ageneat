import type { ApiConfigurationRequest } from './api-configuration'

export interface AgentApiSlot { id: string; request: ApiConfigurationRequest; displayNames: Record<string, string> }
export interface AgentApiSettings { archivedIds: string[]; slots: AgentApiSlot[]; activeId: string | null; revision: string }
export type AgentApiAction =
  | { kind: 'apply'; slotId?: string; request: ApiConfigurationRequest; displayNames: Record<string, string> }
  | { kind: 'catalogPreview'; resourceId: string; serviceId: string }
  | { kind: 'official' }
  | { kind: 'remove'; slotId: string }

export interface AgentApiPreview { token: string; needsConfirmation: boolean; path: string; removed: string; written: string }
export type ConfirmAgentApiChange = (preview: AgentApiPreview) => Promise<boolean>
