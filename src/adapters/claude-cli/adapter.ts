import type { AgentAdapter } from '../../application/ports/agent-adapter'
import type { NativeScanRequest, NativeScanResult, NativeScannedFile } from '../../contracts/native-scan'
import type { ScanApiKey, ScanMcp, ScanPlugin, ScanReport, ScanResource, ScanSkill } from '../../contracts/scan-result'
import type { ScanResourceKind } from '../../contracts/scan-result'

const textEncoder = new TextEncoder()
const pathsByKind: Record<ScanResourceKind, string[]> = {
  instruction: ['.claude/CLAUDE.md', '.claude/rules'],
  skill: ['.claude/skills'],
  mcp: ['.claude.json'],
  plugin: ['.claude/settings.json', '.claude/plugins/installed_plugins.json'],
  apiKey: ['.claude/settings.json'],
}
const maximumInstructionImportDepth = 5

export class ClaudeCliAdapter implements AgentAdapter {
  readonly agentId = 'claudeCli' as const
  readonly supportStatus = 'supported' as const

  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest {
    return {
      relativePaths: pathsByKind[kind],
    }
  }

  createFollowUpUserScanRequest(kind: ScanResourceKind, result: NativeScanResult): NativeScanRequest | null {
    const files = result.files.map((file) => ({ ...file, normalizedPath: normalizePath(file.sourcePath) }))
    if (kind === 'plugin') {
      const userHome = userHomeFromPluginFiles(files)
      if (!userHome) return null

      const relativePaths = installedUserPlugins(files)
        .map((plugin) => relativePathFromUserHome(plugin.installPath, userHome))
        .filter((path): path is string => path !== null)
      return relativePaths.length > 0 ? { relativePaths } : null
    }

    if (kind !== 'instruction') return null

    const userHome = userHomeFromInstructionFiles(files)
    if (!userHome) return null

    const relativePaths = collectInstructionImportPaths(files, userHome)
      .map((path) => relativePathFromUserHome(path, userHome))
      .filter((path): path is string => path !== null)

    return relativePaths.length > 0 ? { relativePaths } : null
  }

  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport {
    const files = result.files.map((file) => ({ ...file, normalizedPath: normalizePath(file.sourcePath) }))
    const resources: ScanResource[] = kind === 'instruction'
      ? this.readInstructions(files)
      : kind === 'skill'
        ? this.readSkills(files)
        : kind === 'mcp'
          ? this.readMcps(files)
          : kind === 'plugin'
            ? this.readPlugins(files)
            : this.readApiKeys(files)

    return {
      agentId: this.agentId,
      resources: resources.sort(compareScanResources),
      skippedPaths: result.skippedPaths,
    }
  }

  private readInstructions(files: NormalizedFile[]): ScanResource[] {
    const userHome = userHomeFromInstructionFiles(files)
    const importedPaths = userHome
      ? new Set(collectInstructionImportPaths(files, userHome))
      : new Set<string>()

    return files
      .filter((file) => isNativeInstruction(file) || importedPaths.has(normalizeAbsolutePath(file.sourcePath)))
      .map((file) => ({
        fullLoadBytes: file.sizeBytes,
        fullLoadTokens: estimateTokens(file.content),
        id: `instruction:${file.normalizedPath}`,
        kind: 'instruction' as const,
        name: basename(file.normalizedPath),
        resolvedPath: file.resolvedPath,
        sourcePath: file.sourcePath,
        type: instructionType(file),
      }))
  }

  private readSkills(files: NormalizedFile[]): ScanSkill[] {
    return files
      .filter((file) => /\/\.claude\/skills\/[^/]+\/SKILL\.md$/u.test(file.normalizedPath))
      .map((skillFile) => {
        const skillPath = dirname(skillFile.normalizedPath)
        const name = basename(skillPath)
        const description = frontmatterValue(skillFile.content, 'description')
        const extraFiles = files.filter((file) => file.normalizedPath.startsWith(`${skillPath}/`) && file.normalizedPath !== skillFile.normalizedPath)
        const preload = description ? `${name}\n${description}` : name

        return {
          description,
          extraFileBytes: extraFiles.reduce((total, file) => total + file.sizeBytes, 0),
          extraFileCount: extraFiles.length,
          fullLoadBytes: skillFile.sizeBytes,
          fullLoadTokens: estimateTokens(skillFile.content),
          id: `skill:${skillFile.normalizedPath}`,
          kind: 'skill' as const,
          name,
          preloadBytes: byteLength(preload),
          preloadTokens: estimateTokens(preload),
          resolvedPath: dirname(skillFile.resolvedPath),
          sourcePath: dirname(skillFile.sourcePath),
        }
      })
  }

  private readMcps(files: NormalizedFile[]): ScanMcp[] {
    const config = files.find((file) => file.normalizedPath.endsWith('/.claude.json'))
    const mcpServers = getObject(safeJson(config?.content)?.mcpServers)
    if (!mcpServers || !config) return []

    return Object.entries(mcpServers).flatMap(([name, definition]) => {
      const record = getObject(definition)
      if (!record) return []
      const transport = typeof record.command === 'string'
        ? 'stdio'
        : typeof record.url === 'string'
          ? 'streamableHttp'
          : 'unknown'

      return [{
        description: typeof record.description === 'string' ? record.description : null,
        id: `mcp:${name}`,
        kind: 'mcp' as const,
        name,
        resolvedPath: config.resolvedPath,
        sourcePath: config.sourcePath,
        transport,
      }]
    })
  }

  private readPlugins(files: NormalizedFile[]): ScanPlugin[] {
    const settings = files.find((file) => file.normalizedPath.endsWith('/.claude/settings.json'))
    const enabledPlugins = getObject(safeJson(settings?.content)?.enabledPlugins) ?? {}

    return installedUserPlugins(files)
      .map((plugin) => {
        const pluginPath = normalizeAbsolutePath(plugin.installPath)
        const pluginFiles = files.filter((file) => isPathAtOrBelow(file.sourcePath, pluginPath))
        const manifestFile = pluginFiles.find((file) => file.normalizedPath.endsWith('/.claude-plugin/plugin.json'))
        const manifest = getObject(safeJson(manifestFile?.content))
        const name = typeof manifest?.name === 'string' ? manifest.name : plugin.name
        const agentCount = pluginAgentCount(pluginFiles, pluginPath)
        const skillCount = pluginSkillCount(pluginFiles, pluginPath)
        const mcpCount = pluginMcpServerCount(pluginFiles, manifest)
        const hookFileCount = pluginHookCount(pluginFiles, pluginPath, manifest)

        return {
          agentCount,
          description: typeof manifest?.description === 'string' ? manifest.description : null,
          enabled: enabledValue(plugin.identifier, enabledPlugins),
          hookFileCount,
          id: `plugin:${plugin.identifier}:${plugin.scope}:${plugin.version ?? 'unknown'}`,
          kind: 'plugin' as const,
          marketplace: plugin.marketplace,
          mcpCount,
          name,
          resolvedPath: manifestFile ? dirname(dirname(manifestFile.resolvedPath)) : plugin.installPath,
          scope: plugin.scope,
          skillCount,
          sourcePath: manifestFile ? dirname(dirname(manifestFile.sourcePath)) : plugin.installPath,
          version: plugin.version ?? (typeof manifest?.version === 'string' ? manifest.version : null),
        }
      })
  }

  private readApiKeys(files: NormalizedFile[]): ScanApiKey[] {
    const settings = files.find((file) => file.normalizedPath.endsWith('/.claude/settings.json'))
    const environment = getObject(safeJson(settings?.content)?.env)
    const apiKey = getString(environment?.ANTHROPIC_AUTH_TOKEN)
    const baseUrl = getString(environment?.ANTHROPIC_BASE_URL)
    if (!settings || (!apiKey && !baseUrl)) return []

    return [{
      apiKey,
      baseUrl,
      id: `apiKey:${settings.normalizedPath}:ANTHROPIC_AUTH_TOKEN`,
      kind: 'apiKey',
      name: 'ANTHROPIC_AUTH_TOKEN',
      resolvedPath: settings.resolvedPath,
      sourcePath: settings.sourcePath,
    }]
  }
}

interface NormalizedFile extends NativeScannedFile {
  normalizedPath: string
}

interface InstalledUserPlugin {
  identifier: string
  installPath: string
  marketplace: string
  name: string
  scope: string
  version: string | null
}

function normalizePath(path: string): string {
  return path.replaceAll('\\', '/')
}

function isNativeInstruction(file: NormalizedFile): boolean {
  return file.normalizedPath.endsWith('/.claude/CLAUDE.md') || /\/\.claude\/rules\/.*\.md$/u.test(file.normalizedPath)
}

function isUserClaudeInstruction(file: NormalizedFile): boolean {
  return file.normalizedPath.endsWith('/.claude/CLAUDE.md')
}

function instructionType(file: NormalizedFile): 'main' | 'rule' | 'included' {
  if (isUserClaudeInstruction(file)) return 'main'
  if (/\/\.claude\/rules\/.*\.md$/u.test(file.normalizedPath)) return 'rule'
  return 'included'
}

function compareScanResources(left: ScanResource, right: ScanResource): number {
  if (left.kind === 'instruction' && right.kind === 'instruction') {
    const typeOrder = { main: 0, rule: 1, included: 2 } as const
    const typeDifference = typeOrder[left.type] - typeOrder[right.type]
    if (typeDifference !== 0) return typeDifference
  }

  return left.name.localeCompare(right.name)
}

function userHomeFromInstructionFiles(files: NormalizedFile[]): string | null {
  const rootInstruction = files.find(isUserClaudeInstruction)
  if (!rootInstruction) return null

  const path = normalizeAbsolutePath(rootInstruction.sourcePath)
  const suffix = '/.claude/CLAUDE.md'
  return path.endsWith(suffix) ? path.slice(0, -suffix.length) : null
}

function userHomeFromPluginFiles(files: NormalizedFile[]): string | null {
  const configurationFile = files.find((file) => (
    file.normalizedPath.endsWith('/.claude/settings.json')
    || file.normalizedPath.endsWith('/.claude/plugins/installed_plugins.json')
  ))
  if (!configurationFile) return null

  const path = normalizeAbsolutePath(configurationFile.sourcePath)
  const marker = '/.claude/'
  const markerIndex = path.indexOf(marker)
  return markerIndex > 0 ? path.slice(0, markerIndex) : null
}

function installedUserPlugins(files: NormalizedFile[]): InstalledUserPlugin[] {
  const installedPluginsFile = files.find((file) => file.normalizedPath.endsWith('/.claude/plugins/installed_plugins.json'))
  const plugins = getObject(safeJson(installedPluginsFile?.content)?.plugins)
  if (!plugins) return []

  const installedPlugins: InstalledUserPlugin[] = []
  const seen = new Set<string>()
  for (const [identifier, records] of Object.entries(plugins)) {
    const identity = pluginIdentity(identifier)
    for (const record of getArray(records)) {
      const entry = getObject(record)
      const installPath = getString(entry?.installPath)
      const scope = getString(entry?.scope)
      if (!installPath || scope !== 'user') continue

      const key = `${identifier}:${scope}:${installPath}`
      if (seen.has(key)) continue
      seen.add(key)
      installedPlugins.push({
        identifier,
        installPath,
        marketplace: identity.marketplace,
        name: identity.name,
        scope,
        version: getString(entry?.version),
      })
    }
  }

  return installedPlugins.sort((first, second) => first.identifier.localeCompare(second.identifier))
}

function pluginSkillCount(files: NormalizedFile[], pluginPath: string): number {
  return new Set(files.flatMap((file) => {
    const relativePath = pluginRelativePath(file, pluginPath)
    if (/^skills\/[^/]+\/SKILL\.md$/u.test(relativePath)) return [dirname(relativePath)]
    if (/^commands\/.+\.md$/u.test(relativePath)) return [relativePath]
    return []
  })).size
}

function pluginAgentCount(files: NormalizedFile[], pluginPath: string): number {
  return files.filter((file) => /^agents\/[^/]+\.md$/u.test(pluginRelativePath(file, pluginPath))).length
}

function pluginMcpServerCount(files: NormalizedFile[], manifest: Record<string, unknown> | null): number {
  const fileServerCount = files
    .filter((file) => file.normalizedPath.endsWith('/.mcp.json'))
    .reduce((total, file) => total + Object.keys(getObject(safeJson(file.content)?.mcpServers) ?? {}).length, 0)
  return fileServerCount + Object.keys(getObject(manifest?.mcpServers) ?? {}).length
}

function pluginHookCount(files: NormalizedFile[], pluginPath: string, manifest: Record<string, unknown> | null): number {
  const hookConfigPath = `${pluginPath}/hooks/hooks.json`
  const hookConfig = files.find((file) => file.normalizedPath === hookConfigPath)
  const hooksByEvent = getObject(safeJson(hookConfig?.content)?.hooks)
  return hookHandlerCount(hooksByEvent) + hookHandlerCount(getObject(manifest?.hooks))
}

function hookHandlerCount(hooksByEvent: Record<string, unknown> | null): number {
  if (!hooksByEvent) return 0

  return Object.values(hooksByEvent).reduce<number>((total, matchers) => {
    if (!Array.isArray(matchers)) return total

    return total + matchers.reduce<number>((matcherTotal, matcher) => {
      const handlers = getObject(matcher)?.hooks
      return matcherTotal + (Array.isArray(handlers) ? handlers.length : 0)
    }, 0)
  }, 0)
}

function pluginRelativePath(file: NormalizedFile, pluginPath: string): string {
  const normalizedPluginPath = normalizeAbsolutePath(pluginPath)
  const normalizedFilePath = normalizeAbsolutePath(file.sourcePath)
  return normalizedFilePath.startsWith(`${normalizedPluginPath}/`)
    ? normalizedFilePath.slice(normalizedPluginPath.length + 1)
    : ''
}

function pluginIdentity(identifier: string): { marketplace: string; name: string } {
  const separator = identifier.lastIndexOf('@')
  return separator > 0
    ? { marketplace: identifier.slice(separator + 1), name: identifier.slice(0, separator) }
    : { marketplace: 'unknown', name: identifier }
}

function collectInstructionImportPaths(files: NormalizedFile[], userHome: string): string[] {
  const filesByPath = new Map<string, NormalizedFile>()
  files.forEach((file) => {
    filesByPath.set(normalizeAbsolutePath(file.sourcePath), file)
    filesByPath.set(normalizeAbsolutePath(file.resolvedPath), file)
  })

  const queue = files
    .filter(isUserClaudeInstruction)
    .map((file) => ({ depth: 0, file }))
  const visitedPaths = new Set<string>()
  const importedPaths = new Set<string>()

  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) continue

    const currentPath = normalizeAbsolutePath(current.file.sourcePath)
    if (visitedPaths.has(currentPath)) continue
    visitedPaths.add(currentPath)
    if (current.depth >= maximumInstructionImportDepth) continue

    for (const reference of instructionImportReferences(current.file.content)) {
      const importedPath = resolveInstructionImportPath(reference, current.file.sourcePath, userHome)
      if (!importedPath) continue
      importedPaths.add(importedPath)

      const importedFile = filesByPath.get(importedPath)
      if (importedFile) queue.push({ depth: current.depth + 1, file: importedFile })
    }
  }

  return [...importedPaths].sort()
}

function instructionImportReferences(content: string | null): string[] {
  if (!content) return []

  const references = new Set<string>()
  const expression = /@((?:~[\\/]|[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])?[^\s`"'<>]+)/gu
  for (const match of content.matchAll(expression)) {
    const reference = match[1].replace(/[),;:\]}]+$/u, '')
    if (reference) references.add(reference)
  }
  return [...references]
}

function resolveInstructionImportPath(reference: string, sourcePath: string, userHome: string): string | null {
  const normalizedHome = normalizeAbsolutePath(userHome)
  const expandedReference = reference.startsWith('~/') || reference.startsWith('~\\')
    ? joinPath(normalizedHome, reference.slice(2))
    : isAbsolutePath(reference)
      ? reference
      : joinPath(dirname(normalizePath(sourcePath)), reference)
  const resolvedPath = normalizeAbsolutePath(expandedReference)

  return isPathWithinUserHome(resolvedPath, normalizedHome) ? resolvedPath : null
}

function relativePathFromUserHome(path: string, userHome: string): string | null {
  const normalizedPath = normalizeAbsolutePath(path)
  const normalizedHome = normalizeAbsolutePath(userHome)
  if (!isPathWithinUserHome(normalizedPath, normalizedHome)) return null

  const relativePath = normalizedPath.slice(normalizedHome.length).replace(/^\/+/, '')
  return relativePath || null
}

function isPathWithinUserHome(path: string, userHome: string): boolean {
  const isWindowsPath = /^[A-Za-z]:\//u.test(userHome)
  const comparablePath = isWindowsPath ? path.toLowerCase() : path
  const comparableHome = isWindowsPath ? userHome.toLowerCase() : userHome
  return comparablePath.startsWith(`${comparableHome}/`)
}

function isPathAtOrBelow(path: string, parentPath: string): boolean {
  const normalizedPath = normalizeAbsolutePath(path)
  const normalizedParentPath = normalizeAbsolutePath(parentPath)
  const isWindowsPath = /^[A-Za-z]:\//u.test(normalizedParentPath)
  const comparablePath = isWindowsPath ? normalizedPath.toLowerCase() : normalizedPath
  const comparableParentPath = isWindowsPath ? normalizedParentPath.toLowerCase() : normalizedParentPath
  return comparablePath === comparableParentPath || comparablePath.startsWith(`${comparableParentPath}/`)
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(path)
}

function joinPath(basePath: string, childPath: string): string {
  return `${basePath.replace(/[\\/]+$/u, '')}/${childPath}`
}

function normalizeAbsolutePath(path: string): string {
  const normalizedPath = normalizePath(path)
  const windowsRoot = normalizedPath.match(/^[A-Za-z]:\//u)?.[0]
  const root = windowsRoot ?? (normalizedPath.startsWith('/') ? '/' : '')
  const segments = normalizedPath.slice(root.length).split('/')
  const normalizedSegments: string[] = []

  for (const segment of segments) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      normalizedSegments.pop()
      continue
    }
    normalizedSegments.push(segment)
  }

  return `${root}${normalizedSegments.join('/')}`
}

function dirname(path: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return separator < 0 ? path : path.slice(0, separator)
}

function basename(path: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return separator < 0 ? path : path.slice(separator + 1)
}

function byteLength(value: string): number {
  return textEncoder.encode(value).byteLength
}

function estimateTokens(value: string | null): number {
  if (!value) return 0
  return Math.ceil(byteLength(value) / 4)
}

function frontmatterValue(content: string | null, key: string): string | null {
  if (!content) return null
  const frontmatter = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/u)?.[1]
  const value = frontmatter?.match(new RegExp(`^${key}:\\s*["']?(.+?)["']?\\s*$`, 'mu'))?.[1]
  return value?.trim() || null
}

function safeJson(content: string | null | undefined): Record<string, unknown> {
  if (!content) return {}
  try {
    return getObject(JSON.parse(content)) ?? {}
  } catch {
    return {}
  }
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function getString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function getObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function enabledValue(identifier: string, enabledPlugins: Record<string, unknown>): boolean | null {
  const value = enabledPlugins[identifier]
  return typeof value === 'boolean' ? value : null
}
