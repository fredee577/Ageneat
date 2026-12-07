import { packages, packageSource, packageEnabled, setPluginEnabled, extensionEntries, extensionSource, canonicalSource } from './project-plugin'
import { piRules } from '../agent-rules'
import type { ResourcePreparationIntent, NativePrepareResourceOrganizeRequest, NativePrepareResourceOrganizeResult } from '../../contracts/resource-organize'
import type { SourceReference, SourceSnapshot, NativeFileWrite } from '../../contracts/source-snapshot'
import { estimateTokensFromBytes } from '../../domain/token-estimate'

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('invalid source object'), { code: 'preconditionFailed', params: { reason: 'invalid source object' } })
  return value as Record<string, unknown>
}
function document(source: SourceSnapshot): Record<string, unknown> { return object(JSON.parse(source.content ?? 'null')) }
const slug = (value: string) => value.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().replace(/^-+|-+$/g, '')

export const pluginLibraryResourceId = (name: string, identifier: string) => `plugin/piAgent/${slug(identifier)}`

export function resourceSourceReferences(request: ResourcePreparationIntent): SourceReference[] {
  const references = [
    ...request.mcps.map((item) => ({ agentId: item.agentId, path: item.originalPath })),
    ...request.plugins.flatMap((item) => [{ agentId: item.agentId, path: item.originalPath }, { agentId: item.agentId, path: item.settingsPath }]),
  ]
  return [...new Map(references.map((item) => [`${item.agentId}:${item.path}`, item])).values()]
}

export function resolveResourceSources(request: ResourcePreparationIntent, snapshots: readonly SourceSnapshot[]): NativePrepareResourceOrganizeRequest {
  const source = (path: string) => {
    const snapshot = snapshots.find((item) => item.agentId === 'piAgent' && item.path === path)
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
      const manifestText = snapshot.textFiles['package.json']
      if (manifestText === undefined && snapshot.files.some((file) => file.path === 'package.json')) throw Object.assign(new Error('unreadable plugin manifest'), { code: 'preconditionFailed', params: { reason: 'unreadable plugin manifest' } })
      const manifest = manifestText === undefined ? null : object(JSON.parse(manifestText))
      const catalog = candidate.identifier.startsWith('extension:') ? { executables: [{ path: candidate.originalPath }] } : pluginCatalog(snapshot)
      if (!Object.values(catalog).some((items) => items.length > 0)) throw Object.assign(new Error('empty plugin'), { code: 'preconditionFailed', params: { reason: 'empty plugin' } })
      const entry = packages(document(settings)).find(entry => canonicalSource(packageSource(entry)) === candidate.identifier)
      if (!candidate.identifier.startsWith('extension:') && !entry) throw { code: 'preconditionFailed', params: { reason: 'fileChanged' } }
      const userEnabled = candidate.identifier.startsWith('extension:') ? extensionEntries(document(settings)).some(value => canonicalSource(extensionSource(value)) === candidate.identifier.slice(10) && !value.startsWith('-')) : packageEnabled(entry)
      return { ...candidate, source: snapshot, settings, manifest, catalog, libraryResourceId: pluginLibraryResourceId(candidate.name, candidate.identifier), nativeEnabled: userEnabled }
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
  for (const candidate of prepared.mcps) if (!candidate.userSkip) object(object(edit(candidate.source).mcpServers)[candidate.name]).enabled = false
  for (const candidate of prepared.plugins) {
    if (candidate.userSkip || (!candidate.userEnabled && candidate.libraryAction !== 'register')) continue
    const config = edit(candidate.settings)
    setPluginEnabled(config, candidate.identifier, false)
  }
  for (const [path, write] of writes) write.content = JSON.stringify(configs.get(path), null, 2)
  return [...writes.values()]
}

function pluginCatalog(snapshot: SourceSnapshot): Record<string, unknown[]> {
  const paths = (test: (path: string) => boolean) => snapshot.files.filter((file) => !file.path.split('/').includes('node_modules') && test(file.path)).map(({ path }) => ({ path }))
  return {
    skills: snapshot.files.filter(({ path }) => !path.split('/').includes('node_modules') && (path === 'SKILL.md' || path.endsWith('/SKILL.md'))).map(({ path, sizeBytes }) => ({ path, sizeBytes, estimatedTokens: estimateTokensFromBytes(sizeBytes) })),
    mcpServers: paths((path) => path.endsWith(piRules.projectMcpPath)),
    lspServers: paths((path) => path.endsWith('.lsp.json')),
    hooks: paths((path) => path.startsWith('hooks/')),
    commands: paths((path) => path.startsWith('commands/') && path.endsWith('.md')),
    agents: paths((path) => path.startsWith('agents/') && path.endsWith('.md')),
    monitors: paths((path) => path === 'monitors/monitors.json'),
    outputStyles: paths((path) => path.startsWith('output-styles/') && path.endsWith('.md')),
    themes: paths((path) => path.startsWith('themes/')),
    executables: snapshot.files.filter(({ path }) => /\.[cm]?[jt]s$/u.test(path) && !path.startsWith('node_modules/')).map(({ path, sizeBytes }) => ({ path, sizeBytes })),
  }
}
