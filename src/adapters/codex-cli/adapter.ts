import { parse } from 'smol-toml'
import type { AgentAdapter } from '../../application/ports/agent-adapter'
import type { NativeScanRequest, NativeScanResult, NativeScannedFile } from '../../contracts/native-scan'
import type { ScanReport, ScanResource, ScanResourceKind, ScanSkill } from '../../contracts/scan-result'

const configPath = '.codex/config.toml'
const encoder = new TextEncoder()

export class CodexCliAdapter implements AgentAdapter {
  readonly agentId = 'codexCli' as const
  readonly supportStatus = 'supported' as const

  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest {
    const paths: Record<ScanResourceKind, string[]> = {
      instruction: ['.codex/AGENTS.override.md', '.codex/AGENTS.md'],
      skill: ['.codex/skills'],
      mcp: [configPath],
      plugin: [configPath],
      apiKey: [configPath],
    }
    return { agentId: this.agentId, relativePaths: paths[kind] }
  }

  createFollowUpUserScanRequest(kind: ScanResourceKind, result: NativeScanResult): NativeScanRequest | null {
    if (kind !== 'plugin') return null
    const config = readConfig(result.files)
    const relativePaths = Object.keys(object(config?.value.plugins) ?? {}).flatMap((identifier) => {
      const identity = pluginIdentity(identifier)
      return identity ? [`.codex/plugins/cache/${identity.marketplace}/${identity.name}`] : []
    })
    return relativePaths.length ? { agentId: this.agentId, relativePaths } : null
  }

  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport {
    let resources: ScanResource[] = []
    if (kind === 'instruction') {
      resources = result.files.filter((file) => /\/\.codex\/AGENTS(?:\.override)?\.md$/u.test(normalize(file.sourcePath))).map((file) => ({
        kind: 'instruction', id: `instruction:${normalize(file.sourcePath)}`, name: basename(file.sourcePath), type: 'main',
        importOrigin: null, fullLoadBytes: file.sizeBytes, fullLoadTokens: tokens(file.content), sourcePath: file.sourcePath, resolvedPath: file.resolvedPath,
      }))
    } else if (kind === 'skill') resources = readSkills(result)
    else {
      const config = readConfig(result.files)
      if (config && kind === 'mcp') {
        resources = Object.entries(object(config.value.mcp_servers) ?? {}).flatMap(([name, value]) => {
          const record = object(value)
          return record ? [{
            kind: 'mcp', id: `mcp:${name}`, name, description: string(record.description),
            transport: typeof record.command === 'string' ? 'stdio' : typeof record.url === 'string' ? 'streamableHttp' : 'unknown',
            sourcePath: config.file.sourcePath, resolvedPath: config.file.resolvedPath,
          }] : []
        })
      } else if (config && kind === 'apiKey') {
        resources = Object.entries(object(config.value.model_providers) ?? {}).flatMap(([name, value]) => {
          const record = object(value)
          const apiKey = string(record?.experimental_bearer_token)
          // 沿用明文 Key 收录口径，不把模型或环境变量引用作为凭据。 / Keep the plaintext-key rule; models and environment references are not credentials.
          return apiKey ? [{ kind: 'apiKey', id: `apiKey:${name}`, name, apiKey, baseUrl: string(record?.base_url), sourcePath: config.file.sourcePath, resolvedPath: config.file.resolvedPath }] : []
        })
      } else if (config && kind === 'plugin') {
        resources = Object.entries(object(config.value.plugins) ?? {}).flatMap(([identifier, value]) => {
          const identity = pluginIdentity(identifier)
          const setting = object(value)
          if (!identity || typeof setting?.enabled !== 'boolean') return []
          const prefix = `/.codex/plugins/cache/${identity.marketplace}/${identity.name}/`
          const manifests = result.files.filter((file) => {
            const path = normalize(file.sourcePath)
            const offset = path.lastIndexOf(prefix)
            return offset >= 0 && /^[^/]+\/\.codex-plugin\/plugin\.json$/u.test(path.slice(offset + prefix.length))
          })
          // 只处理可唯一定位的本地包，不创建配置占位或多版本缓存资源。 / Require one identifiable local package; do not create config placeholders or cache-version resources.
          if (manifests.length !== 1) return []
          const file = manifests[0]
          const manifest = json(file.content)
          if (!string(manifest?.name)) return []
          const root = dirname(dirname(normalize(file.sourcePath)))
          const files = result.files.filter((item) => normalize(item.sourcePath).startsWith(`${root}/`))
          const relative = (item: NativeScannedFile) => normalize(item.sourcePath).slice(root.length + 1)
          const mcpFile = files.find((item) => relative(item) === '.mcp.json')
          const hooksFile = files.find((item) => relative(item) === 'hooks/hooks.json')
          const mcpCount = Object.keys(object(json(mcpFile?.content)?.mcpServers) ?? {}).length + Object.keys(object(manifest?.mcpServers) ?? {}).length
          return [{
            kind: 'plugin', id: `plugin:${identifier}:user:${string(manifest?.version) ?? 'unknown'}`,
            name: identity.name, marketplace: identity.marketplace, description: string(manifest?.description), enabled: setting.enabled,
            version: string(manifest?.version), scope: 'user', sourcePath: dirname(dirname(file.sourcePath)), resolvedPath: dirname(dirname(file.resolvedPath)),
            skillCount: files.filter((item) => /^skills\/[^/]+\/SKILL\.md$/u.test(relative(item))).length,
            agentCount: files.filter((item) => /^agents\/[^/]+\.md$/u.test(relative(item))).length,
            mcpCount, hookFileCount: hookCount(object(json(hooksFile?.content)?.hooks)) + hookCount(object(manifest?.hooks)),
          }]
        })
      }
    }
    return { agentId: this.agentId, rootAvailable: result.rootAvailable, resources: resources.sort((a, b) => a.name.localeCompare(b.name)), skippedPaths: result.skippedPaths, symlinkPaths: result.symlinkPaths ?? [] }
  }

  // 原接口要求整理方法；扫描预检返回空候选，其余入口明确不支持。 / The existing interface requires organization methods; scan preflight has no candidates and other operations are unsupported.
  createSkillOrganizeCandidates() { return { candidates: [] } }
  createResourceOrganizePreparationRequest() { return { mcps: [], plugins: [], apiKeys: [] } }
  resourceSourceReferences() { return [] }
  resolveResourceSources() { return { mcps: [], plugins: [], apiKeys: [] } }
  createUserBackupPlan(): never { throw new Error('unsupported') }
  createInstructionOrganizeRequest(): never { throw new Error('unsupported') }
  createInstructionOrganizePreparationRequest(): never { throw new Error('unsupported') }
  createSkillOrganizeRequest(): never { throw new Error('unsupported') }
  createResourceOrganizeRequest(): never { throw new Error('unsupported') }
  createNewInstructionTargets(): never { throw new Error('unsupported') }
}

function readSkills(result: NativeScanResult): ScanSkill[] {
  const resources: ScanSkill[] = result.files.filter((file) => /\/\.codex\/skills\/[^/.][^/]*\/SKILL\.md$/u.test(normalize(file.sourcePath))).map((file) => {
    const path = dirname(normalize(file.sourcePath))
    const name = basename(path)
    const frontmatter = file.content?.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/u)?.[1]
    const description = frontmatter?.match(/^description:\s*["']?(.+?)["']?\s*$/mu)?.[1]?.trim() || null
    const preload = description ? `${name}\n${description}` : name
    const extras = result.files.filter((item) => normalize(item.sourcePath).startsWith(`${path}/`) && item.sourcePath !== file.sourcePath)
    return { kind: 'skill', id: `skill:${normalize(file.sourcePath)}`, name, description, fullLoadBytes: file.sizeBytes, fullLoadTokens: tokens(file.content), preloadBytes: encoder.encode(preload).length, preloadTokens: tokens(preload), extraFileCount: extras.length, extraFileBytes: extras.reduce((total, item) => total + item.sizeBytes, 0), sourcePath: dirname(file.sourcePath), resolvedPath: dirname(file.resolvedPath) }
  })
  for (const link of result.danglingLinks ?? []) {
    if (!/\/\.codex\/skills\/[^/.][^/]*$/u.test(normalize(link.sourcePath))) continue
    resources.push({ kind: 'skill', id: `skill:${normalize(link.sourcePath)}`, name: basename(link.sourcePath), description: null, linkStatus: 'unavailable', fullLoadBytes: 0, fullLoadTokens: 0, preloadBytes: 0, preloadTokens: 0, extraFileCount: 0, extraFileBytes: 0, sourcePath: link.sourcePath, resolvedPath: link.sourcePath })
  }
  return resources
}

function readConfig(files: NativeScannedFile[]) {
  const file = files.find((item) => normalize(item.sourcePath).endsWith(`/${configPath}`))
  if (!file) return null
  if (file.content === null) throw new Error('scanFailed')
  return { file, value: parse(file.content) }
}
function pluginIdentity(identifier: string) {
  const parts = identifier.split('@')
  return parts.length === 2 && parts.every((part) => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(part)) ? { name: parts[0], marketplace: parts[1] } : null
}
function hookCount(hooks: Record<string, unknown> | null): number {
  return Object.values(hooks ?? {}).reduce<number>((total, matchers) => total + (Array.isArray(matchers) ? matchers.reduce<number>((sum, matcher) => sum + (Array.isArray(object(matcher)?.hooks) ? (object(matcher)!.hooks as unknown[]).length : 0), 0) : 0), 0)
}
function object(value: unknown): Record<string, unknown> | null { return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null }
function json(content: string | null | undefined): Record<string, unknown> | null { try { return object(JSON.parse(content ?? '')) } catch { return null } }
function string(value: unknown): string | null { return typeof value === 'string' ? value : null }
function normalize(path: string): string { return path.replaceAll('\\', '/') }
function basename(path: string): string { return normalize(path).split('/').at(-1) ?? path }
function dirname(path: string): string { return path.slice(0, Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))) }
function tokens(content: string | null): number { return content ? Math.ceil(encoder.encode(content).byteLength / 4) : 0 }
