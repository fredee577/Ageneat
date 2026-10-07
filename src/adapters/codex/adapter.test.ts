import { describe, expect, it } from 'vitest'
import { CodexAdapter } from './adapter'
import type { NativeScanResult, NativeScannedFile } from '../../contracts/native-scan'
import type { NativePrepareResourceOrganizeResult } from '../../contracts/resource-organize'
import type { NativePrepareSkillOrganizeResult } from '../../contracts/skill-organize'

const adapter = new CodexAdapter()
const file = (path: string, content: string | null): NativeScannedFile => ({ sourcePath: `/home/test/${path}`, resolvedPath: `/home/test/${path}`, content, sizeBytes: new TextEncoder().encode(content ?? '').length })
const scan = (...files: NativeScannedFile[]): NativeScanResult => ({ rootAvailable: true, files, skippedPaths: [], symlinkPaths: [] })
const config = (content: string | null) => file('.codex/config.toml', content)
const manifest = (version = '1') => file(`.codex/plugins/cache/test/demo/${version}/.codex-plugin/plugin.json`, '{"name":"demo","version":"1"}')

describe('Codex 原有资源契约', () => {
  it('项目 Library 接受通用资源与 Codex Plugin，不接受其他 Agent Plugin', () => {
    expect(adapter.supportsLibraryResource({ id: 'instruction/demo', kind: 'instruction' } as never)).toBe(true)
    expect(adapter.supportsLibraryResource({ id: 'skill/demo', kind: 'skill' } as never)).toBe(true)
    expect(adapter.supportsLibraryResource({ id: 'mcp/demo', kind: 'mcp' } as never)).toBe(true)
    expect(adapter.supportsLibraryResource({ id: 'plugin/codex/demo', kind: 'plugin' } as never)).toBe(true)
    expect(adapter.supportsLibraryResource({ id: 'plugin/claude/demo', kind: 'plugin' } as never)).toBe(false)
  })

  it('发现两个主指令文件，不添加 active 或新 type', () => {
    const report = adapter.interpretUserScan('instruction', scan(file('.codex/AGENTS.md', '主指令'), file('.codex/AGENTS.override.md', '覆盖')))
    expect(report.resources).toHaveLength(2)
    expect(Object.keys(report).sort()).toEqual(['agentId', 'resources', 'rootAvailable', 'skippedPaths', 'symlinkPaths'])
    for (const resource of report.resources) {
      expect(resource).toMatchObject({ type: 'main', kind: 'instruction', importOrigin: null })
      expect(Object.keys(resource).sort()).toEqual(['fullLoadBytes', 'fullLoadTokens', 'id', 'importOrigin', 'kind', 'name', 'resolvedPath', 'sourcePath', 'type'])
    }
  })

  it('Skill 按原目录名和负载规则发现，不收录插件和内置 Skill', () => {
    const attachment = file('.codex/skills/demo/assets/image.bin', null)
    attachment.sizeBytes = 123
    const report = adapter.interpretUserScan('skill', scan(file('.codex/skills/demo/SKILL.md', '---\ndescription: 示例\n---\n正文'), attachment, file('.codex/skills/.system/builtin/SKILL.md', '内置'), manifest()))
    expect(report.resources).toMatchObject([{ name: 'demo', description: '示例', extraFileCount: 1, extraFileBytes: 123 }])
    expect(report.resources[0]).not.toHaveProperty('activation')
  })

  it('解析禁用 MCP 和 TOML 引号键，不给 MCP 添加 enabled', () => {
    const report = adapter.interpretUserScan('mcp', scan(config('[mcp_servers."local.demo"]\ncommand = "node"\nenabled = false\n[mcp_servers.remote]\nurl = "https://example.test/mcp"')))
    expect(report.resources).toMatchObject([{ name: 'local.demo', transport: 'stdio' }, { name: 'remote', transport: 'streamableHttp' }])
    for (const resource of report.resources) expect(resource).not.toHaveProperty('enabled')
  })

  it('插件只输出可唯一匹配的配置与本地包，enabled 保持 boolean', () => {
    const cfg = config('[plugins."demo@test"]\nenabled = false\n[plugins."missing@test"]\nenabled = true')
    const report = adapter.interpretUserScan('plugin', scan(cfg, manifest()))
    expect(report.resources).toHaveLength(1)
    expect(report.resources[0]).toMatchObject({ id: 'plugin:demo@test', name: 'demo', enabled: false, version: '1' })
    expect(report.resources[0]).not.toHaveProperty('installationStatus')
    expect(adapter.interpretUserScan('plugin', scan(cfg, manifest('1'), manifest('2'))).resources).toEqual([])
    expect(adapter.interpretUserScan('plugin', scan(manifest())).resources).toEqual([])
  })

  it('插件缓存快照仅允许受边界约束的只读软链接解析', () => {
    const report = adapter.interpretUserScan('plugin', scan(config('[plugins."demo@test"]\nenabled = true'), manifest()))
    const intent = adapter.createResourceOrganizePreparationRequest(report, ['plugin'])
    expect(adapter.resourceSourceReferences(intent)).toEqual([
      { agentId: 'codex', path: '.codex/config.toml' },
      { agentId: 'codex', allowReadOnlySymlinks: true, path: '.codex/plugins/cache/test/demo/1' },
    ])
  })

  it('插件后续读取仅来自合法配置标识，不读取整个缓存', () => {
    const cfg = config('[plugins."demo@test"]\nenabled = true\n[plugins."../escape@test"]\nenabled = true')
    expect(adapter.createUserScanRequest('plugin').relativePaths).toEqual(['.codex/config.toml'])
    expect(adapter.createFollowUpUserScanRequest('plugin', scan(cfg))?.relativePaths).toEqual(['.codex/plugins/cache/test/demo'])
  })

  it('共享配置中的凭据不生成资源，整理 MCP 保留 provider 原文', () => {
    const provider = '[model_providers.direct]\nexperimental_bearer_token = "fixture-secret"\nbase_url = "https://example.test/v1"\n'
    const content = provider + '[mcp_servers.demo]\ncommand = "node"\n'
    const result = scan(config(content))
    for (const kind of ['instruction', 'skill', 'mcp', 'plugin'] as const) {
      const report = adapter.interpretUserScan(kind, result)
      expect(report.resources.every(resource => resource.kind === kind)).toBe(true)
      expect(JSON.stringify(report)).not.toContain('fixture-secret')
    }
    const report = adapter.interpretUserScan('mcp', result)
    const source = { agentId: 'codex' as const, path: '.codex/config.toml', checksum: 'hash', content, files: [], textFiles: {} }
    const resolved = adapter.resolveResourceSources(adapter.createResourceOrganizePreparationRequest(report, ['mcp']), [source])
    const prepared: NativePrepareResourceOrganizeResult = { ...resolved, plugins: [], conflicts: [], mcps: resolved.mcps.map(candidate => ({ ...candidate, checksum: 'hash', resourceId: 'mcp/demo', libraryStatus: 'new', transport: 'stdio' })) }
    const request = adapter.createResourceOrganizeRequest(report, ['mcp'], 'backup', prepared, [])
    expect(Object.keys(request).sort()).toEqual(['backupId', 'decisions', 'mcps', 'nativeWrites', 'plugins', 'prepared'])
    expect(request.nativeWrites[0].content).toBe(provider)
  })

  it('缺失配置为空，损坏配置走原扫描错误，不创建 diagnostics', () => {
    expect(adapter.interpretUserScan('mcp', scan()).resources).toEqual([])
    expect(() => adapter.interpretUserScan('mcp', scan(config('[')))).toThrow()
    expect(() => adapter.interpretUserScan('mcp', scan(config(null)))).toThrow()
  })

  it('只将用户 MCP 纳入整理，插件和宿主注入项继续可见但不管理', () => {
    const report = adapter.interpretUserScan('mcp', scan(
      config('[mcp_servers.user]\ncommand = "node"\n[mcp_servers.computer-use]\ncommand = "desktop"\n[mcp_servers.node_repl]\ncommand = "/Applications/ChatGPT.app/Contents/node_repl"'),
      file('.codex/plugins/cache/openai/bundle/1/.mcp.json', '{"mcpServers":{"computer-use":{"command":"plugin"}}}'),
    ))
    expect(report.resources.filter((resource) => resource.kind === 'mcp').map((resource) => [resource.name, resource.origin])).toEqual([
      ['computer-use', 'pluginDerived'], ['node_repl', 'hostManaged'], ['user', 'user'],
    ])
    expect(adapter.createResourceOrganizePreparationRequest(report, ['mcp']).mcps).toEqual([{ agentId: 'codex', name: 'user', originalPath: '.codex/config.toml' }])
  })

  it('为双主 Instruction、原生 Skill 和配置清理生成同一批计划', () => {
    const instructionReport = adapter.interpretUserScan('instruction', scan(file('.codex/AGENTS.md', 'a'), file('.codex/AGENTS.override.md', 'b')))
    expect(adapter.createInstructionOrganizePreparationRequest(instructionReport).sources.map((source) => source.originalPath)).toEqual(['.codex/AGENTS.md', '.codex/AGENTS.override.md'])
    expect(adapter.createNewInstructionTargets()).toEqual([{ agentId: 'codex', fileName: 'AGENTS.md', originalPath: '.codex/AGENTS.md' }])
    const skillReport = adapter.interpretUserScan('skill', scan(file('.codex/skills/demo/SKILL.md', '---\nname: demo\n---')))
    expect(adapter.createSkillOrganizeCandidates(skillReport, 'move').candidates).toMatchObject([{ originalPath: '.codex/skills/demo', sourceMode: 'move', removeSource: true }])
    expect(adapter.createUserBackupPlan(skillReport, ['skill']).entries).toEqual([
      { modules: ['skill'], originalPath: '.codex/skills/demo', plannedOperation: 'move' },
      { modules: ['agentSettings'], originalPath: '.codex/config.toml', plannedOperation: 'modify' },
    ])
  })

  it('只删除已整理 Skill 与 MCP 的 TOML 局部配置，保留其他排版和条目', () => {
    const skillReport = adapter.interpretUserScan('skill', scan(file('.codex/skills/demo/SKILL.md', '---\nname: demo\n---')))
    const content = '# keep\n[[skills.config]]\npath = "/home/test/.codex/skills/demo/SKILL.md"\nenabled = false\n\n[[skills.config]]\npath = "/home/test/.codex/skills/other/SKILL.md"\nenabled = true\n\n[mcp_servers.demo]\ncommand = "node"\n[mcp_servers.demo.env]\nTOKEN = "x"\n\n[mcp_servers.keep]\nurl = "https://example.test"\n'
    const source = { agentId: 'codex' as const, path: '.codex/config.toml', checksum: 'config-hash', content, textFiles: {}, files: [] }
    const preparedSkills = { candidates: [{ agentId: 'codex', originalPath: '.codex/skills/demo', removeSource: true }], conflicts: [] } as unknown as NativePrepareSkillOrganizeResult
    const skillWrites = adapter.createSkillOrganizeNativeWrites(skillReport, preparedSkills, [source])
    expect(skillWrites[0].content).not.toContain('skills/demo/SKILL.md')
    expect(skillWrites[0].content).toContain('skills/other/SKILL.md')

    const preparedResources = {
      plugins: [], conflicts: [],
      mcps: [{ agentId: 'codex', name: 'demo', originalPath: '.codex/config.toml', source }],
    } as unknown as NativePrepareResourceOrganizeResult
    const request = adapter.createResourceOrganizeRequest(skillReport, ['mcp'], 'backup', preparedResources, [], preparedSkills)
    expect(request.nativeWrites[0].content).not.toContain('skills/demo/SKILL.md')
    expect(request.nativeWrites[0].content).not.toContain('[mcp_servers.demo]')
    expect(request.nativeWrites[0].content).not.toContain('[mcp_servers.demo.env]')
    expect(request.nativeWrites[0].content).toContain('[mcp_servers.keep]')
  })
})
