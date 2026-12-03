import { describe, expect, it } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { PluginValidationInput } from '../contracts/plugin-validation'
import { validatePluginAvailability } from './plugin-validation'

const adapters = createAdapterRegistry()
function file(sourcePath: string, content: string | null) {
  return { sourcePath, resolvedPath: sourcePath, content, sizeBytes: content?.length ?? 0 }
}
function claude(enabled: unknown = true): PluginValidationInput {
  const root = '/home/demo/.claude'
  const path = `${root}/plugins/cache/market/demo/1`
  return {
    scope: 'user', configRoot: root, inspectedPaths: [root],
    scan: { rootAvailable: true, skippedPaths: [], files: [
      file(`${root}/settings.json`, JSON.stringify({ enabledPlugins: { 'demo@market': enabled } })),
      file(`${root}/plugins/installed_plugins.json`, JSON.stringify({ plugins: { 'demo@market': [{ scope: 'user', installPath: path }] } })),
      file(`${path}/.claude-plugin/plugin.json`, '{"name":"demo"}'),
      file(`${path}/skills/demo/SKILL.md`, '# Demo'),
    ] },
  }
}
function codex(content: string): PluginValidationInput {
  return { scope: 'user', configRoot: '/home/demo/.codex', inspectedPaths: ['/home/demo/.codex'], scan: { rootAvailable: true, skippedPaths: [], files: [file('/home/demo/.codex/config.toml', content)] } }
}
const run = (input: PluginValidationInput) => validatePluginAvailability('claude', input, adapters)

describe('Claude Plugin availability', () => {
  it.each([true, false])('确认安装及显式布尔状态 %s 均通过，且只读无哈希', enabled => {
    const input = claude(enabled)
    const before = JSON.stringify(input)
    const result = run(input)
    expect(result).toMatchObject({ incomplete: false, issues: [], plugins: [{ passed: true, installationCheck: { passed: true }, configuration: { status: enabled ? 'enabled' : 'disabled' } }] })
    expect(JSON.stringify(input)).toBe(before)
    expect(JSON.stringify(result)).not.toContain('hash')
  })
  it('配置缺失不是禁用，登记插件仍返回', () => {
    const input = claude(); input.scan.files = input.scan.files.filter(f => !f.sourcePath.endsWith('/settings.json'))
    expect(run(input).plugins[0]).toMatchObject({ passed: false, configuration: { status: 'unconfigured', reason: 'missingEntry' } })
  })
  it.each(['false', 'enabled', 1, null])('不把非法状态 %s 猜测成布尔值', state => {
    expect(run(claude(state)).plugins[0]).toMatchObject({ passed: false, configuration: { status: 'readFailed', reason: 'invalidEnabledValue' } })
  })
  it('安装登记不可读时保留配置条目并报告不完整', () => {
    const input = claude(); input.scan.files[1].content = null
    expect(run(input)).toMatchObject({ incomplete: true, plugins: [{ passed: false, installationCheck: { reason: 'readFailed' }, configuration: { status: 'enabled' } }] })
  })
  it('不将项目级安装记录用于用户级验证', () => {
    const input = claude(); input.scan.files[1].content = input.scan.files[1].content!.replace('"user"', '"project"')
    expect(run(input).plugins[0].installationCheck.reason).toBe('missingInstallationRecord')
  })
  it('登记本体缺失与未扫描本体明确区分', () => {
    const input = claude(); input.scan.files.splice(2)
    expect(run(input)).toMatchObject({ incomplete: false, plugins: [{ installationCheck: { reason: 'missingFiles' } }] })
    input.inspectedPaths = input.scan.files.map(file => file.sourcePath)
    expect(run(input)).toMatchObject({ incomplete: true, plugins: [{ installationCheck: { reason: 'notInspected' } }] })
  })
  it('组件正文不可读不影响安装校验', () => {
    const input = claude(); input.scan.files[3].content = null
    expect(run(input)).toMatchObject({ incomplete: false, plugins: [{ installationCheck: { passed: true } }] })
  })
  it('登记版本与 manifest 版本不同不影响验证', () => {
    const input = claude(); const registry = JSON.parse(input.scan.files[1].content!)
    registry.plugins['demo@market'][0].version = '1'
    input.scan.files[1].content = JSON.stringify(registry)
    input.scan.files[2].content = '{"name":"demo","version":"2"}'
    expect(run(input).plugins[0].passed).toBe(true)
  })
  it('允许有登记与实体文件的无 manifest 插件', () => {
    const input = claude(); input.scan.files.splice(2, 1)
    expect(run(input).plugins[0].passed).toBe(true)
  })
  it('拒绝身份不匹配、多个安装记录以及越界登记路径', () => {
    const input = claude(); input.scan.files[2].content = '{"name":"other"}'
    expect(run(input).plugins[0].installationCheck.reason).toBe('identityMismatch')
    const registry = JSON.parse(input.scan.files[1].content!)
    registry.plugins['demo@market'].push(registry.plugins['demo@market'][0])
    input.scan.files[1].content = JSON.stringify(registry)
    expect(run(input).plugins[0].installationCheck.reason).toBe('ambiguousInstallation')
    registry.plugins['demo@market'] = [{ scope: 'user', installPath: '/outside' }]
    input.scan.files[1].content = JSON.stringify(registry)
    expect(run(input).plugins[0].installationCheck.reason).toBe('invalidInstallPath')
  })
  it('配置无法解析不冒充空列表，指定目标仍返回原因', () => {
    const input = claude(); input.scan.files[0].content = '{broken'; input.identifiers = ['demo@market', 'missing@market']
    const result = run(input)
    expect(result.incomplete).toBe(true)
    expect(result.plugins).toHaveLength(2)
    expect(result.plugins.every(plugin => plugin.configuration.reason === 'invalidConfiguration')).toBe(true)
  })
  it('跳过路径和失效软链接不能通过', () => {
    const input = claude(); input.scan.skippedPaths = [input.scan.files[2].sourcePath]
    expect(run(input).plugins[0].installationCheck.reason).toBe('readFailed')
    input.scan.skippedPaths = []; input.scan.danglingLinks = [{ sourcePath: input.scan.files[2].sourcePath, targetPath: '/missing' }]
    expect(run(input).incomplete).toBe(true)
    expect(run(input).plugins[0].passed).toBe(false)
  })
})

describe('Codex Plugin availability', () => {
  it('只有合法 manifest 即通过安装检查，不要求内部组件', () => {
    const input = codex('[plugins."demo@market"]\nenabled = false')
    input.scan.files.push(file('/home/demo/.codex/plugins/cache/market/demo/1/.codex-plugin/plugin.json', '{"name":"demo"}'))
    expect(validatePluginAvailability('codex', input, adapters)).toMatchObject({ incomplete: false, issues: [], plugins: [{ passed: true, installationCheck: { passed: true }, configuration: { status: 'disabled' } }] })
  })
  it.each([
    ['enabled = true', 'enabled', undefined],
    ['enabled = "disabled"', 'readFailed', 'invalidEnabledValue'],
    ['description = "demo"', 'unconfigured', 'missingEnabledField'],
  ])('解析字段 %s', (fields, status, reason) => {
    const result = validatePluginAvailability('codex', codex(`[plugins."demo@market"]\n${fields}`), adapters)
    expect(result.plugins[0].configuration.status).toBe(status)
    expect(result.plugins[0].configuration.reason).toBe(reason)
  })
  it('无配置的指定插件仍返回未配置；根不可读不返回成功空结果', () => {
    const input = codex(''); input.identifiers = ['demo@market']
    expect(validatePluginAvailability('codex', input, adapters).plugins[0].configuration.reason).toBe('missingEntry')
    input.scan.rootAvailable = false
    expect(validatePluginAvailability('codex', input, adapters).plugins[0].configuration.reason).toBe('rootUnavailable')
  })
})

function installedCodex(): PluginValidationInput {
  const input = codex('[plugins."demo@market"]\nenabled = true')
  const base = '/home/demo/.codex/plugins/cache/market/demo/1'
  input.scan.files.push(file(`${base}/.codex-plugin/plugin.json`, '{"name":"demo","skills":"./skills/"}'), file(`${base}/skills/demo/SKILL.md`, '# Demo'))
  return input
}
const runCodex = (input: PluginValidationInput) => validatePluginAvailability('codex', input, adapters)
it.each(['plugin.json', '.codex-plugin/plugin.json'])('Windows 扩展路径和反斜杠识别 Codex manifest：%s', manifest => {
  const input = installedCodex()
  const win = (path: string) => path.replace('/home/demo', 'C:/Users/demo').replaceAll('/', '\\')
  input.configRoot = win(input.configRoot)
  input.inspectedPaths = input.inspectedPaths.map(win)
  input.scan.files = input.scan.files.slice(0, 1).map(item => ({ ...item, sourcePath: win(item.sourcePath), resolvedPath: win(item.resolvedPath) }))
  const path = win(`/home/demo/.codex/plugins/cache/market/demo/1/${manifest}`)
  input.scan.files.push({ ...file(path, '{"name":"demo"}'), resolvedPath: `\\\\?\\${path}` })
  expect(runCodex(input).plugins[0].passed).toBe(true)
  input.scan.files[1].resolvedPath = `\\\\?\\${path.replace('cache\\', 'cache-other\\')}`
  expect(runCodex(input).plugins[0].installationCheck.reason).toBe('invalidInstallPath')
})
it('Codex 实体完整时通过，latest 同实体软链接不造成多版本误判', () => {
  const input = installedCodex()
  const aliases = input.scan.files.slice(1).map(f => ({ ...f, sourcePath: f.sourcePath.replace('/demo/1/', '/demo/latest/') }))
  input.scan.files.push(...aliases)
  expect(runCodex(input)).toMatchObject({ incomplete: false, plugins: [{ passed: true, installationCheck: { path: '/home/demo/.codex/plugins/cache/market/demo/1' } }] })
})
it('Codex 多个真实版本、越界 manifest 和断链不能通过', () => {
  const input = installedCodex()
  input.scan.files.push(file('/home/demo/.codex/plugins/cache/market/demo/2/.codex-plugin/plugin.json', '{"name":"demo"}'))
  expect(runCodex(input).plugins[0].installationCheck.reason).toBe('ambiguousInstallation')
  input.scan.files.pop(); input.scan.files[1].resolvedPath = '/outside/.codex-plugin/plugin.json'
  expect(runCodex(input).plugins[0].installationCheck.reason).toBe('invalidInstallPath')
  input.scan.danglingLinks = [{ sourcePath: '/home/demo/.codex/plugins/cache/market/demo/latest', targetPath: '/missing' }]
  expect(runCodex(input)).toMatchObject({ incomplete: true, plugins: [{ passed: false }] })
})
it('Codex 识别 portable manifest 及扩展中声明的 MCP 配置', () => {
  const input = installedCodex(); const base = '/home/demo/.codex/plugins/cache/market/demo/1'
  input.scan.files = [input.scan.files[0], file(`${base}/plugin.json`, '{"name":"demo","extensions":{"com.openai":{"mcpServers":"./mcp.json"}}}'), file(`${base}/mcp.json`, '{"mcpServers":{"demo":{"command":"tool"}}}')]
  expect(runCodex(input).plugins[0].passed).toBe(true)
  input.scan.files.pop()
  expect(runCodex(input).plugins[0].passed).toBe(true)
})
it('Codex 检查 manifest 身份和格式，不诊断组件路径或正文', () => {
  const input = installedCodex(); input.scan.files[1].content = '{"name":"other"}'
  expect(runCodex(input).plugins[0].installationCheck.reason).toBe('identityMismatch')
  input.scan.files[1].content = '{bad'
  expect(runCodex(input).plugins[0].installationCheck.reason).toBe('invalidManifest')
  input.scan.files[1].content = '{"name":"demo","skills":"./../outside"}'
  expect(runCodex(input).plugins[0].passed).toBe(true)
  input.scan.files[1].content = '{"name":"demo","skills":"./skills/"}'; input.scan.files[2].content = null
  expect(runCodex(input)).toMatchObject({ incomplete: false, plugins: [{ passed: true }] })
})

it('Codex 声明的 skills 目录为空也不影响安装检查', () => {
  const input = installedCodex()
  input.scan.files[1].content = '{"name":"demo","skills":"./skills/","hooks":{"hooks":{"Stop":[{}]}}}'
  input.scan.files.pop()
  expect(runCodex(input).plugins[0]).toMatchObject({ passed: true, installationCheck: { passed: true } })
})
