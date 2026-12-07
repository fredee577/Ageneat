import type { ProjectFile } from '../../contracts/project-write'
import { document, object } from './project-plugin'

// 项目开关覆盖不是独立服务器，不作为可导入资源。 / Project state overrides are not standalone importable servers.
export function mcpDocument(file: ProjectFile): Record<string, unknown> {
  const config = document(file)
  if (config.mcpServers === undefined) return config
  return { ...config, mcpServers: Object.fromEntries(Object.entries(object(config.mcpServers)).filter(([, value]) => {
    const entry = object(value)
    return typeof entry.command === 'string' || typeof entry.url === 'string'
  })) }
}
export function mcpConnection(value: unknown, name: string): Record<string, unknown> {
  const entry = object(value)
  if (!/^[\w-]+$/u.test(name) || entry.type === 'sse' || !('command' in entry || 'url' in entry)) throw { code: 'unsupported', params: {} }
  return { ...entry, ...(entry.enabled === false ? { enabled: true } : {}) }
}
