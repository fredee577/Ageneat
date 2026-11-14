import type { ApiProtocol } from '../domain/providers/catalog'
import type { ConfigurationScope } from './project-write'

export interface ApiConfigurationTarget { agentId: string; scope: ConfigurationScope; projectPath?: string }
export interface ApiConfigurationInput extends ApiConfigurationTarget { resourceId: string; serviceId: string; model?: string; roles?: Record<string, string> }
export interface ApiConfigurationRequest extends ApiConfigurationTarget { protocol: ApiProtocol; resourceId: string; serviceId: string; model: string; roles: Record<string, string> }
// 绑定只保存定位与管理关系，不保存密钥或原生配置副本。 / Bindings contain ownership, never credentials or configuration copies.
export interface ApiConfigurationBinding { protocol: ApiProtocol; resourceId: string; serviceId: string; model: string; roles: Record<string, string>; targetPath: string; managedFields: string[][] }
export interface ApiConfigurationPreview { request: ApiConfigurationRequest; checksum: string; changed: boolean; targetPath: string; managedFields: string[][]; binding: ApiConfigurationBinding | null }
export interface ApiConfigurationResult { changed: boolean; binding: ApiConfigurationBinding }
export interface ApiConfigurationAdapter { resolve(input: ApiConfigurationInput): ApiConfigurationRequest }
