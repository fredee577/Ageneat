import type { ProjectClearCheck, ProjectClearWrite } from '../contracts/project-write'

// 仅移除 Lock 明确拥有的条目；共享文件中的其他配置必须保留。 / Remove only lock-owned entries and preserve unrelated configuration.
export function projectClearWrites(check: ProjectClearCheck, rules: { pluginConfigPath: string; pluginConfigKey: string; mcpConfigPaths: readonly string[]; mcpConfigKey: string }, decode: (text: string) => Record<string, unknown>, encode: (document: Record<string, unknown>) => string): ProjectClearWrite[] {
  return check.outputs.flatMap(output => {
    if (output.hash) return []
    const file = check.files.find(file => file.path === output.path)
    if (!file?.hash || file.bytes === null) return []
    const isMcp = rules.mcpConfigPaths.includes(output.path)
    const isPlugin = rules.pluginConfigPath === output.path
    const pluginKeys = isPlugin ? (isMcp ? output.pluginKeys ?? [] : output.ownedKeys) : []
    const keys = [...(output.entries ?? []).map(entry => entry.keyPath), ...pluginKeys.map(key => [rules.pluginConfigKey, key])]
    if (!keys.length) return []
    const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(file.bytes))
    const document = decode(text)
    if (!document || typeof document !== 'object' || Array.isArray(document)) throw Error('Invalid configuration')
    for (const path of keys) {
      if (path.length !== 2 || !path[1] || path.some(key => ['__proto__', 'prototype', 'constructor'].includes(key))) throw Error('Invalid owned key')
      if (!(isMcp && path[0] === rules.mcpConfigKey) && !(isPlugin && path[0] === rules.pluginConfigKey)) throw Error('Invalid owned field')
      const group = document[path[0]]
      if (group === undefined) continue
      if (!group || typeof group !== 'object' || Array.isArray(group)) throw Error('Invalid configuration field')
      delete (group as Record<string, unknown>)[path[1]]
    }
    return [{ path: file.path, expectedHash: file.hash, bytes: [...new TextEncoder().encode(encode(document))] }]
  })
}
