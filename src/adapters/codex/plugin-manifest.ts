import { codexRules } from '../agent-rules'
import { record } from '../plugin-validation'

export const pluginManifestPaths = codexRules.pluginManifestPaths

// 两个入口复用同一身份检查，不检查版本或组件。 / Share identity checks without version or component validation.
export function readPluginManifest(content: string | null | undefined, name: string) {
  if (content == null) return { reason: 'readFailed' as const }
  let manifest: Record<string, unknown> | undefined
  try { manifest = record(JSON.parse(content)) } catch { /* 统一返回格式错误。 / Return a consistent format error. */ }
  if (!manifest) return { reason: 'invalidManifest' as const }
  if (manifest.name !== name) return { reason: 'identityMismatch' as const }
  return { manifest }
}
