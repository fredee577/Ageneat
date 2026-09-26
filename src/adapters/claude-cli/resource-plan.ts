import type { ResourcePreparationIntent, NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult } from '../../contracts/resource-organize'
import type { SourceReference, SourceSnapshot, NativeFileWrite } from '../../contracts/source-snapshot'
import { estimateTokensFromBytes } from '../../domain/token-estimate'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('invalid source object'), { code: 'preconditionFailed', params: { reason: 'invalid source object' } })
  return value as Record<string, unknown>
}
function document(source: SourceSnapshot): Record<string, unknown> { return object(JSON.parse(source.content ?? 'null')) }
const slug = (value: string) => value.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().replace(/^-+|-+$/g, '')

export function resourceSourceReferences(request: ResourcePreparationIntent): SourceReference[] {
  const references = [
    ...request.mcps.map((item) => ({ agentId: item.agentId, path: item.originalPath })),
    ...request.apiKeys.map((item) => ({ agentId: item.agentId, path: item.originalPath })),
    ...request.plugins.flatMap((item) => [{ agentId: item.agentId, path: item.originalPath }, { agentId: item.agentId, path: item.settingsPath }]),
  ]
  return [...new Map(references.map((item) => [`${item.agentId}:${item.path}`, item])).values()]
}

export function resolveResourceSources(request: ResourcePreparationIntent, snapshots: readonly SourceSnapshot[]): NativePrepareResourceOrganizeRequest {
  const source = (path: string) => {
    const snapshot = snapshots.find((item) => item.agentId === 'claudeCli' && item.path === path)
    if (!snapshot) throw Object.assign(new Error('missing source snapshot'), { code: 'preconditionFailed', params: { reason: 'missing source snapshot' } })
    return snapshot
  }
  return {
    mcps: request.mcps.map((candidate) => {
      const snapshot = source(candidate.originalPath)
      const definition = object(object(document(snapshot).mcpServers)[candidate.name])
      const transport = typeof definition.command === 'string' ? 'stdio' : typeof definition.url === 'string' ? 'streamableHttp' : null
      if (!transport) throw Object.assign(new Error('invalid MCP transport'), { code: 'preconditionFailed', params: { reason: 'invalid MCP transport' } })
      return { ...candidate, source: snapshot, definition, definitionTransport: transport }
    }),
    plugins: request.plugins.map((candidate) => {
      const snapshot = source(candidate.originalPath)
      const settings = source(candidate.settingsPath)
      const manifestText = snapshot.textFiles['.claude-plugin/plugin.json']
      if (manifestText === undefined && snapshot.files.some((file) => file.path === '.claude-plugin/plugin.json')) throw Object.assign(new Error('unreadable plugin manifest'), { code: 'preconditionFailed', params: { reason: 'unreadable plugin manifest' } })
      const manifest = manifestText === undefined ? null : object(JSON.parse(manifestText))
      const catalog = pluginCatalog(snapshot)
      if (!Object.values(catalog).some((items) => items.length > 0)) throw Object.assign(new Error('empty plugin'), { code: 'preconditionFailed', params: { reason: 'empty plugin' } })
      const enabled = document(settings).enabledPlugins
      const userEnabled = enabled !== null && typeof enabled === 'object' && !Array.isArray(enabled)
        ? (enabled as Record<string, unknown>)[candidate.identifier] === true : false
      return { ...candidate, source: snapshot, settings, manifest, catalog, libraryResourceId: `plugin/claude-cli/${slug(candidate.name)}`, nativeEnabled: userEnabled }
    }),
    apiKeys: request.apiKeys.map((candidate) => {
      const snapshot = source(candidate.originalPath)
      const env = object(document(snapshot).env)
      const value = env[candidate.keyName]
      if (typeof value !== 'string') throw Object.assign(new Error('missing API key'), { code: 'preconditionFailed', params: { reason: 'missing API key' } })
      const url = candidate.baseUrlKey ? env[candidate.baseUrlKey] : undefined
      return { ...candidate, source: snapshot, value, baseUrl: typeof url === 'string' ? url : null }
    }),
  }
}

export function createResourceWrites(prepared: NativePrepareResourceOrganizeResult): NativeFileWrite[] {
  const writes = new Map<string, NativeFileWrite>()
  const configs = new Map<string, Record<string, unknown>>()
  const edit = (source: SourceSnapshot | undefined) => {
    if (!source) throw Object.assign(new Error('missing confirmed source'), { code: 'preconditionFailed', params: { reason: 'missing confirmed source' } })
    let config = configs.get(source.path)
    if (!config) {
      config = document(source)
      configs.set(source.path, config)
      writes.set(source.path, { agentId: source.agentId, originalPath: source.path, expectedChecksum: source.checksum, content: '' })
    }
    return config
  }
  for (const candidate of prepared.mcps) if (!candidate.userSkip) delete object(edit(candidate.source).mcpServers)[candidate.name]
  for (const candidate of prepared.plugins) {
    if (candidate.userSkip || (!candidate.userEnabled && candidate.libraryAction !== 'register')) continue
    const config = edit(candidate.settings)
    if (config.enabledPlugins === undefined) config.enabledPlugins = {}
    object(config.enabledPlugins)[candidate.identifier] = false
  }
  for (const [path, write] of writes) write.content = JSON.stringify(configs.get(path), null, 2)
  return [...writes.values()]
}

function pluginCatalog(snapshot: SourceSnapshot): Record<string, unknown[]> {
  const paths = (test: (path: string) => boolean) => snapshot.files.filter((file) => test(file.path)).map(({ path }) => ({ path }))
  return {
    skills: snapshot.files.filter(({ path }) => path === 'SKILL.md' || path.endsWith('/SKILL.md')).map(({ path, sizeBytes }) => ({ path, sizeBytes, estimatedTokens: estimateTokensFromBytes(sizeBytes) })),
    mcpServers: paths((path) => path.endsWith('.mcp.json')),
    lspServers: paths((path) => path.endsWith('.lsp.json')),
    hooks: paths((path) => path.startsWith('hooks/')),
    commands: paths((path) => path.startsWith('commands/') && path.endsWith('.md')),
    agents: paths((path) => path.startsWith('agents/') && path.endsWith('.md')),
    monitors: paths((path) => path === 'monitors/monitors.json'),
    outputStyles: paths((path) => path.startsWith('output-styles/') && path.endsWith('.md')),
    themes: paths((path) => path.startsWith('themes/')),
    executables: snapshot.files.filter(({ path }) => path.startsWith('bin/')).map(({ path, sizeBytes }) => ({ path, sizeBytes })),
  }
}
