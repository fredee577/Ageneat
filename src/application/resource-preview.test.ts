import { expect, it, vi } from 'vitest'
import { resourcePreviewInformation, createResourcePreviewReader, libraryPreview, nativePluginPreview, resourcePreviewStatusFields } from './resource-preview'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { ResourcePreviewRequest } from '../contracts/resource-preview'
const request: ResourcePreviewRequest = { kind: 'mcp', name: 'demo', resourceId: 'mcp/demo', path: '.mcp.json', scope: 'project', agentId: 'claude', projectPath: '/p' }
it('MCP 展示对应原始条目，保留环境变量值且不显示相邻条目', async () => {
  for (const agentId of ['claude', 'codex'] as const) {
    const text = agentId === 'claude' ? '{"mcpServers":{"demo":{"env":{"TOKEN":"raw-value"}},"other":{"secret":"other"}}}' : '[mcp_servers.demo.env]\nTOKEN="raw-value"\n[mcp_servers.other]\nsecret="other"'
    const read = vi.fn(async () => ({ ok: true as const, value: { text, truncated: false } }))
    const output = await createResourcePreviewReader(createAdapterRegistry(), read)({ ...request, agentId })
    expect(output.text).toContain('raw-value')
    expect(output.text).not.toContain('other')
    expect(read).toHaveBeenCalledTimes(1)
  }
})
it('Library MCP 只展示连接定义，长文本截取并提示', async () => {
  const read = async () => ({ ok: true as const, value: { text: JSON.stringify({ spec: { connection: { command: 'x'.repeat(9000) } } }), truncated: false } })
  const result = await createResourcePreviewReader(createAdapterRegistry(), read)({ ...request, scope: 'library' })
  expect(result.text).toHaveLength(8000)
  expect(result.truncated).toBe(true)
})
it('实际配置路径优先于 Library 路径，不把 Modified 内容冒充 Library 原文', () => {
  const item = libraryPreview({ id: 'skill/demo', kind: 'skill', name: 'demo', path: '~/.ageneat/library/skills/demo', previewPath: '.codex/skills/demo', modified: true, tags: [], description: '', estimatedTokens: 0 })
  expect(item.source).toMatchObject({ native: true, path: '.codex/skills/demo' })
})
it('Plugin 只展示定义，不展示保存的启用状态', async () => {
  const read = async () => ({ ok: true as const, value: { text: JSON.stringify({ spec: { plugin: { version: '1.0', skills: ['demo'] }, enabled: true } }), truncated: false } })
  const result = await createResourcePreviewReader(createAdapterRegistry(), read)({ ...request, scope: 'library', kind: 'plugin' })
  expect(result.text).toContain('1.0')
  expect(result.text).toContain('demo')
  expect(result.text).not.toContain('enabled')
})

it.each([String.raw`\\server\share\file`, String.raw`\\?\C:\work\file`, String.raw`\\?\UNC\server\share\file`])('reveals absolute Windows paths unchanged within the project boundary: %s', async path => {
  const { createResourcePreviewRevealer } = await import('./resource-preview')
  const reveal = vi.fn(async () => ({ ok: true as const, value: undefined }))
  await createResourcePreviewRevealer(reveal)({ scope: 'project', projectPath: 'C:\\work', path })
  expect(reveal).toHaveBeenCalledWith({ boundary: 'projectFolder', path })
})

it('路径定位按项目、用户与资源库选择现有安全边界', async () => {
  const { createResourcePreviewRevealer } = await import('./resource-preview')
  const reveal = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const run = createResourcePreviewRevealer(reveal)
  await run({ scope: 'project', projectPath: '/demo/project/', path: '.mcp.json' })
  expect(reveal).toHaveBeenLastCalledWith({ boundary: 'projectFolder', path: '/demo/project/.mcp.json' })
  await run({ scope: 'project', projectPath: '/demo', path: '/projects/other/.mcp.json' })
  expect(reveal).toHaveBeenLastCalledWith({ boundary: 'projectFolder', path: '/projects/other/.mcp.json' })
  await run({ scope: 'user', projectPath: '', path: '/home/demo/.claude/settings.json' })
  expect(reveal).toHaveBeenLastCalledWith({ boundary: 'userScan', path: '/home/demo/.claude/settings.json' })
  await run({ scope: 'library', projectPath: '', path: '~/.ageneat/library/skills/demo' })
  expect(reveal).toHaveBeenLastCalledWith({ boundary: 'ageneatLibrary', path: '~/.ageneat/library/skills/demo' })
})

it('Edit 和 Overview 即使传入不同页面元数据也使用相同 Library Information', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const resource = { id: 'skill/demo', name: 'demo', kind: 'skill' as const, path: '~/.ageneat/library/skills/demo', description: '统一描述', tags: [], estimatedTokens: 0, version: '2', skillMetrics: { skillTotalBytes: 100, preloadBytes: 10, fullLoadBytes: 90, extraFileCount: 0 } }
  const read = vi.fn(async () => ({ text: 'actual content', truncated: false }))
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [resource], unavailableCount: 0 } }), read)
  const source = { path: '.claude/skills/demo', resourceId: resource.id, native: true }
  const edit = await load({ name: 'demo', kind: 'skill', source, description: '过时描述', metrics: { ...resource.skillMetrics, skillTotalBytes: 200 } }, request)
  const overview = await load({ name: 'demo', kind: 'skill', source, status: {  } }, request)
  expect(edit.information).toEqual(overview.information)
  expect(edit.information).toMatchObject({ description: '统一描述', version: '2', path: resource.path, metrics: resource.skillMetrics })
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ path: source.path, scope: 'project' }))
  expect(edit.document?.text).toBe('actual content')
})

it('Plugin 按完整标识匹配统一元数据和正文，不按同名误匹配', async () => {
  const { createResourcePreviewLoader, nativePluginPreview } = await import('./resource-preview')
  const resource = { id: 'plugin/demo', name: 'demo', kind: 'plugin' as const, pluginIdentifier: 'demo@market-a', path: '~/.ageneat/library/plugins/demo', description: '插件描述', tags: [], estimatedTokens: 0, version: '3' }
  const read = vi.fn(async () => ({ text: 'plugin definition', truncated: false }))
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [resource], unavailableCount: 0 } }), read)
  const plugin = { name: 'demo', identifier: 'demo@market-a', filePath: '.claude/settings.json' }
  const edit = await load(nativePluginPreview(plugin, [resource]), request)
  const overview = await load(nativePluginPreview(plugin, []), request)
  expect(overview).toEqual(edit)
  expect(overview.information).toMatchObject({ description: '插件描述', version: '3', path: resource.path })
  expect(read).toHaveBeenLastCalledWith(expect.objectContaining({ scope: 'library', path: resource.path }))
  const unknown = await load(nativePluginPreview({ ...plugin, identifier: 'demo@market-b' }, []), request)
  expect(unknown.information.description).toBeUndefined()
  expect(unknown.document).toBeUndefined()
})

it('原生 Instruction 统一使用文件正文计算 Tokens，不套用 Library 模块描述', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const resource = { id: 'instruction/demo', kind: 'instruction' as const, name: 'AGENTS.md', path: '~/.ageneat/library/instructions/demo.md', description: '模块描述', tags: [], estimatedTokens: 999 }
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [resource], unavailableCount: 0 } }), async () => ({ text: '# Native file', tokens: 4, truncated: false }))
  const source = { path: '/demo/AGENTS.md', resourceId: 'nativeInstruction//demo/AGENTS.md', native: true }
  const edit = await load({ name: 'AGENTS.md', kind: 'instruction', body: '旧正文', source }, request)
  const overview = await load({ name: 'AGENTS.md', kind: 'instruction', tokens: 999, description: '', source }, request)
  expect(edit.information).toEqual(overview.information)
  expect(edit.information.tokens).toBe(4)
  expect(edit.information.description).toBeUndefined()
  expect(edit.document).toEqual(overview.document)
})

it('未入库原生资源不会因页面单独传入描述与统计而产生 Information 差异', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [], unavailableCount: 0 } }), async () => ({ text: 'native', truncated: false }))
  const source = { path: '.claude/skills/new', resourceId: 'skill/new', native: true }
  const edit = await load({ name: 'new', kind: 'skill', source, description: '页面描述', metrics: { skillTotalBytes: 12, preloadBytes: 4, fullLoadBytes: 8, extraFileCount: 0 } }, request)
  const overview = await load({ name: 'new', kind: 'skill', source }, request)
  expect(edit).toEqual(overview)
})

it('正文读取失败仍保留统一基础信息，并明确返回错误', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const resource = { id: 'mcp/demo', name: 'demo', kind: 'mcp' as const, description: '统一描述', path: '~/.ageneat/library/mcps/demo', tags: [], estimatedTokens: 0 }
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [resource], unavailableCount: 0 } }), async () => { throw Error('read failed') })
  const result = await load(libraryPreview(resource), request)
  expect(result).toMatchObject({ information: { description: '统一描述' }, error: 'read failed' })
})

it('原始 Library 未携带 Plugin 标识时，通过现有读取接口解析后再匹配', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const resource = { id: 'plugin/demo', name: 'demo', kind: 'plugin' as const, path: '~/.ageneat/library/plugins/demo', description: '完整信息', tags: [], estimatedTokens: 0 }
  const identify = vi.fn(async () => ({ ok: true as const, value: { agentId: 'claude' as const, identifier: 'demo@market' } }))
  const read = vi.fn(async () => ({ text: 'definition', truncated: false }))
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [resource], unavailableCount: 0 } }), read, identify)
  const result = await load({ name: 'demo', kind: 'plugin', identifier: 'demo@market' }, request)
  expect(identify).toHaveBeenCalledWith(resource.id, resource.path)
  expect(result.information).toMatchObject({ identifier: 'demo@market', description: '完整信息' })
  expect(result.document?.text).toBe('definition')
  const otherAgent = await load({ name: 'demo', kind: 'plugin', identifier: 'demo@market' }, { ...request, agentId: 'codex' })
  expect(otherAgent.information.description).toBeUndefined()
})

it('界面刷新标记不能透传至拒绝未知字段的原生预览接口', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const read = vi.fn(async (input: ResourcePreviewRequest) => {
    expect(Object.keys(input).sort()).toEqual(['agentId', 'kind', 'name', 'path', 'projectPath', 'resourceId', 'scope'])
    return { text: '正文正常加载', truncated: false }
  })
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [], unavailableCount: 0 } }), read)
  const location = { agentId: 'claude' as const, scope: 'project' as const, projectPath: '/demo', revision: '2' }
  const result = await load({ name: 'AGENTS.md', kind: 'instruction', source: { path: 'AGENTS.md', resourceId: 'nativeInstruction/AGENTS.md', native: true } }, location)
  expect(result.error).toBeUndefined()
  expect(result.document?.text).toBe('正文正常加载')
  expect(read).toHaveBeenCalledTimes(1)
})

it('新建 Instruction 不读取不存在的文件，已有文件通过统一入口读取', async () => {
  const { nativeInstructionPreview, createResourcePreviewLoader } = await import('./resource-preview')
  const read = vi.fn(async () => ({ text: 'existing', truncated: false }))
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources: [], unavailableCount: 0 } }), read)
  const draft = nativeInstructionPreview('AGENTS.md', 'AGENTS.md', { path: 'AGENTS.md', hash: null, bytes: null })
  expect((await load(draft, request)).error).toBeUndefined()
  expect(read).not.toHaveBeenCalled()
  expect(nativeInstructionPreview('AGENTS.md', undefined).source).toBeUndefined()
  const existing = nativeInstructionPreview('AGENTS.md', undefined, { path: 'AGENTS.md', hash: 'baseline', bytes: [] })
  expect((await load(existing, request)).document?.text).toBe('existing')
  expect(read).toHaveBeenCalledTimes(1)
})

it('无关 Plugin 的损坏不会阻断匹配成功的预览，无法确认身份时仍报错', async () => {
  const { createResourcePreviewLoader } = await import('./resource-preview')
  const resources = ['good', 'broken'].map(name => ({ id: `plugin/${name}`, name, kind: 'plugin' as const, path: `~/.ageneat/library/plugins/${name}`, description: name, tags: [], estimatedTokens: 0 }))
  const load = createResourcePreviewLoader(async () => ({ ok: true, value: { resources, unavailableCount: 0 } }), async () => ({ text: 'definition', truncated: false }), async id => {
    if (id === 'plugin/broken') return { ok: false, error: { code: 'notFound', params: {} } }
    return { ok: true, value: { agentId: 'claude', identifier: 'good@market' } }
  })
  expect(await load({ name: 'good', kind: 'plugin', identifier: 'good@market' }, request)).toMatchObject({ information: { description: 'good' }, document: { text: 'definition' } })
  await expect(load({ name: 'unknown', kind: 'plugin', identifier: 'unknown@market' }, request)).rejects.toThrow('notFound')
})


it.each(['instruction', 'plugin', 'mcp'] as const)('%s 统一只生成 Path 字段', kind => {
  expect(resourcePreviewStatusFields({ name: 'demo', kind, status: { path: '.config/demo' } }, { text: '', target: '/target', truncated: false })).toEqual([['configurationPath', '.config/demo']])
})

it('业务状态不进入卡片数据，Skill copy 不组装链接目标', () => {
  const resource = { id: 'skill/demo', kind: 'skill' as const, name: 'demo', path: '/library/demo', previewPath: '.claude/skills/demo', access: 'readOnly' as const, modified: true, skillMode: 'copy' as const, previewTarget: '/target', tags: [], description: '', estimatedTokens: 0 }
  const item = libraryPreview(resource)
  expect(item.status).toEqual({ path: '.claude/skills/demo', writeMode: 'copy', linkTarget: undefined })
  expect(resourcePreviewStatusFields(item)).toEqual([['configurationPath', '.claude/skills/demo'], ['writeMode', 'copy']])
  expect(resource.access).toBe('readOnly')
  expect(resource.modified).toBe(true)
})

it('Skill link 目标缺失仍生成字段，Preset 不生成状态字段', () => {
  expect(resourcePreviewStatusFields({ name: 'demo', kind: 'skill', status: { writeMode: 'symlink' } })).toEqual([['configurationPath', undefined], ['writeMode', 'link'], ['linkTarget', undefined]])
  expect(resourcePreviewStatusFields({ name: 'demo', kind: 'preset' })).toEqual([])
})

it('原生 Plugin 统一只组装配置路径，不借用 Library 状态', () => {
  const plugin = { name: 'demo', identifier: 'demo@market', filePath: '.claude/settings.json' }
  const resource = { id: 'plugin/demo', kind: 'plugin' as const, name: 'demo', pluginIdentifier: plugin.identifier, path: '/library/demo', modified: true, tags: [], description: '', estimatedTokens: 0 }
  expect(nativePluginPreview(plugin, [resource]).status).toEqual(nativePluginPreview(plugin, []).status)
  expect(nativePluginPreview(plugin, [resource]).status).toEqual({ path: undefined })
})

it('Pi hovercard 保留原生资源类型', () => {
  for (const resourceType of ['package', 'extension'] as const) {
    const plugin = { name: 'demo', identifier: 'npm:demo', filePath: '.pi/settings.json', resourceType }
    expect(resourcePreviewInformation(nativePluginPreview(plugin, []))).toMatchObject({ resourceType })
  }
})


it('Plugin hovercard 使用实体路径覆盖配置位置', async () => {
  const { createResourcePreviewLoader, nativePluginPreview } = await import('./resource-preview')
  const load = createResourcePreviewLoader(
    async () => ({ ok: true, value: { resources: [] } } as any),
    vi.fn(),
    undefined,
    async () => '/home/.pi/agent/learning/demo',
  )
  const result = await load(nativePluginPreview({ name: 'demo', identifier: 'npm:demo', filePath: '.pi/settings.json' }, []), request)
  expect(result.information.path).toBe('/home/.pi/agent/learning/demo')
  expect(result.information.status).toEqual({ path: '/home/.pi/agent/learning/demo' })
})
