import { describe, expect, it } from 'vitest'
import { CodexCliAdapter } from './adapter'
import type { NativeScanResult, NativeScannedFile } from '../../contracts/native-scan'

const adapter = new CodexCliAdapter()
const file = (path: string, content: string | null): NativeScannedFile => ({ sourcePath: `/home/test/${path}`, resolvedPath: `/home/test/${path}`, content, sizeBytes: new TextEncoder().encode(content ?? '').length })
const scan = (...files: NativeScannedFile[]): NativeScanResult => ({ rootAvailable: true, files, skippedPaths: [], symlinkPaths: [] })
const config = (content: string | null) => file('.codex/config.toml', content)
const manifest = (version = '1') => file(`.codex/plugins/cache/test/demo/${version}/.codex-plugin/plugin.json`, '{"name":"demo","version":"1"}')

describe('Codex 原有资源契约', () => {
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
    expect(report.resources[0]).toMatchObject({ name: 'demo', enabled: false, version: '1' })
    expect(report.resources[0]).not.toHaveProperty('installationStatus')
    expect(adapter.interpretUserScan('plugin', scan(cfg, manifest('1'), manifest('2'))).resources).toEqual([])
    expect(adapter.interpretUserScan('plugin', scan(manifest())).resources).toEqual([])
  })

  it('插件后续读取仅来自合法配置标识，不读取整个缓存', () => {
    const cfg = config('[plugins."demo@test"]\nenabled = true\n[plugins."../escape@test"]\nenabled = true')
    expect(adapter.createUserScanRequest('plugin').relativePaths).toEqual(['.codex/config.toml'])
    expect(adapter.createFollowUpUserScanRequest('plugin', scan(cfg))?.relativePaths).toEqual(['.codex/plugins/cache/test/demo'])
  })

  it('API Key 只输出明文凭据，不新增模型或环境变量资源', () => {
    const report = adapter.interpretUserScan('apiKey', scan(config('model = "model-a"\n[model_providers.env]\nenv_key = "CUSTOM_KEY"\n[model_providers.direct]\nexperimental_bearer_token = "fixture-secret"\nbase_url = "https://example.test/v1"')))
    expect(report.resources).toHaveLength(1)
    expect(report.resources[0]).toMatchObject({ name: 'direct', apiKey: 'fixture-secret', baseUrl: 'https://example.test/v1' })
    expect(Object.keys(report.resources[0]).sort()).toEqual(['apiKey', 'baseUrl', 'id', 'kind', 'name', 'resolvedPath', 'sourcePath'])
  })

  it('缺失配置为空，损坏配置走原扫描错误，不创建 diagnostics', () => {
    expect(adapter.interpretUserScan('mcp', scan()).resources).toEqual([])
    expect(() => adapter.interpretUserScan('mcp', scan(config('[')))).toThrow()
    expect(() => adapter.interpretUserScan('apiKey', scan(config(null)))).toThrow()
  })

  it('既有整理接口不生成计划或修改资源', () => {
    expect(adapter.createSkillOrganizeCandidates()).toEqual({ candidates: [] })
    expect(adapter.createResourceOrganizePreparationRequest()).toEqual({ apiKeys: [], mcps: [], plugins: [] })
    expect(() => adapter.createUserBackupPlan()).toThrow('unsupported')
    expect(() => adapter.createNewInstructionTargets()).toThrow('unsupported')
  })
})
