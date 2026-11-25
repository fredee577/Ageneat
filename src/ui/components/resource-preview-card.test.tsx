import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../i18n'
import { ResourcePreviewScopeContext, ResourcePreviewModeContext, EditResourcePreviewCard, OverviewResourcePreviewCard, ResourcePreviewRevealContext, ResourcePreviewLibraryContext } from './resource-preview-card'
it('基础预览隐藏状态，Overview 展示状态和原始 MCP 配置', () => {
  const item = { name: 'demo', kind: 'mcp' as const, body: '{"TOKEN":"raw"}', status: {  } }
  const basic = renderToStaticMarkup(<EditResourcePreviewCard item={item} />)
  expect(basic).not.toContain('Modified')
  expect(basic).toContain('raw')
  expect(renderToStaticMarkup(<OverviewResourcePreviewCard item={item} />)).not.toContain('Modified')
})
it('读取失败仅显示卡片内错误，Plugin 无启用状态', () => {
  const html = renderToStaticMarkup(<OverviewResourcePreviewCard item={{ name: 'plugin', kind: 'plugin' }} error="readFailed" />)
  expect(html).toContain('readFailed')
  expect(html).not.toContain('Enabled')
})

it('两个入口共享页头和正文，Overview 空状态显示占位符', () => {
  const item = { name: 'shared-demo', kind: 'skill' as const, description: '共同描述', body: '共同正文', status: {  } }
  const edit = renderToStaticMarkup(<EditResourcePreviewCard item={item} />)
  const overview = renderToStaticMarkup(<OverviewResourcePreviewCard item={item} />)
  expect(edit.match(/<header>.*?<\/header>/)?.[0]).toBe(overview.match(/<header>.*?<\/header>/)?.[0])
  for (const html of [edit, overview]) {
    expect(html).not.toContain('共同描述')
    expect(html).toContain('共同正文')
  }
  expect(edit).not.toContain('未提供字段')
  expect(overview).toContain('<dt>Write mode</dt><dd><span class="empty-value">-</span></dd>')
  expect(edit).not.toContain('状态值')
  expect(overview).not.toContain('状态值')
})

it('Overview 在读取软链接后展示目标，Edit 保持基础内容', () => {
  const item = { name: 'linked-skill', kind: 'skill' as const }
  const document = { text: '技能正文', target: '/demo/shared-skill', truncated: false }
  expect(renderToStaticMarkup(<OverviewResourcePreviewCard item={item} document={document} />)).toContain('/demo/shared-skill')
  expect(renderToStaticMarkup(<EditResourcePreviewCard item={item} document={document} />)).not.toContain('/demo/shared-skill')
})


it('配置路径改为 Path，有定位服务时显示可点击路径', () => {
  const item = { name: 'demo', kind: 'mcp' as const, status: { path: '/demo/.mcp.json' } }
  const html = renderToStaticMarkup(<ResourcePreviewRevealContext.Provider value={async () => ({ ok: true, value: undefined })}><OverviewResourcePreviewCard item={item} /></ResourcePreviewRevealContext.Provider>)
  expect(html).toContain('<dt>Path</dt>')
  expect(html).not.toContain('Configuration path')
  expect(html).toContain('class="resource-preview-card__path"')
  expect(html).toContain('/demo/.mcp.json</button>')
  const unavailable = renderToStaticMarkup(<OverviewResourcePreviewCard item={item} />)
  expect(unavailable).not.toContain('resource-preview-card__path')
})

it.each(['instruction', 'skill', 'plugin', 'mcp', 'preset'] as const)('%s 的两个入口全局隐藏 Source 和 Description', kind => {
  const item = { name: 'demo', kind, path: '/demo/source.md', description: '隐藏描述', body: '正文' }
  for (const Card of [EditResourcePreviewCard, OverviewResourcePreviewCard]) {
    const html = renderToStaticMarkup(<Card item={item} />)
    expect(html).not.toContain('/demo/source.md')
    expect(html).not.toContain('隐藏描述')
    expect(html).not.toContain('<dt>Source</dt>')
    expect(html).not.toContain('<dt>Description:</dt>')
    if (kind === 'preset') expect(html).not.toContain('正文')
    else expect(html).toContain('正文')
  }
})


it.each(['instruction', 'skill', 'plugin', 'mcp', 'preset'] as const)('%s 两个入口基础内容完全一致，Overview 只增加状态', kind => {
  const item = { name: 'same-resource', kind, path: '/demo/source', description: '相同描述', body: '相同正文', status: {  } }
  const edit = renderToStaticMarkup(<EditResourcePreviewCard item={item} />)
  const overview = renderToStaticMarkup(<OverviewResourcePreviewCard item={item} />)
  const information = (html: string) => html.slice(html.indexOf('<section class="resource-preview-card__information">')).replace(/<!--.*?-->/gs, '').replace(/<template.*?<\/template>/gs, '')
  expect(information(overview)).toBe(information(edit))
  expect(edit).not.toContain('resource-preview-card__status')
  expect(overview.includes('resource-preview-card__status')).toBe(kind !== 'preset')
})


it('缺失路径显示占位符，读取文档后补全写入方式', () => {
  const item = { name: 'demo', kind: 'skill' as const, status: { writeMode: undefined } }
  const html = renderToStaticMarkup(<OverviewResourcePreviewCard item={item} document={{ text: '', truncated: false }} />)
  expect(html).toContain('<dt>Path</dt><dd><span class="empty-value">-</span></dd>')
  expect(html).toContain('<dt>Write mode</dt><dd>copy</dd>')
  expect(html.match(/<dt>Write mode<\/dt>/g)).toHaveLength(1)
})

it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('两种卡片均按全局模式渲染 Markdown，原文模式保留源码', Card => {
  const item = { name: 'markdown-demo', kind: 'instruction' as const, body: '# 标题\n\n**重点**\n\n- 列表\n\n```ts\nconst ready = true\n```' }
  const render = (mode: 'source' | 'rendered') => renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={item} /></ResourcePreviewModeContext.Provider>)
  const html = render('rendered')
  expect(html).toContain('<h1>标题</h1>')
  expect(html).toContain('<strong>重点</strong>')
  expect(html).toContain('<li>列表</li>')
  expect(html).toContain('language-ts')
  expect(html).not.toContain('resource-preview-card__source')
  expect(render('source')).toContain('resource-preview-card__source')
  expect(render('source')).not.toContain('<h1>标题</h1>')
})
it.each(['mcp', 'plugin'] as const)('%s 在渲染模式下仍保留配置源码', kind => {
  const html = renderToStaticMarkup(<ResourcePreviewModeContext.Provider value="rendered"><EditResourcePreviewCard item={{ name: 'json', kind, body: '{"command":"node"}' }} /></ResourcePreviewModeContext.Provider>)
  expect(html).toContain('resource-preview-card__source')
  expect(html).not.toContain('resource-preview-card__markdown')
})

it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('共享 Markdown 渲染支持 GFM 表格、对齐及单元格格式', Card => {
  const item = { name: 'table', kind: 'instruction' as const, body: '| 资源 | 说明 |\n| :--- | ---: |\n| **Skill** | `code-review` |' }
  const render = (mode: 'source' | 'rendered') => renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={item} /></ResourcePreviewModeContext.Provider>)
  const html = render('rendered')
  expect(html).toContain('<table>')
  expect(html).toContain('<thead>')
  expect(html).toContain('<th style="text-align:left">资源</th>')
  expect(html).toContain('<td style="text-align:right"><code>code-review</code></td>')
  expect(html).toContain('<strong>Skill</strong>')
  expect(render('source')).not.toContain('<table>')
})

it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('渲染以纯文本显示 YAML 信息头，保留正文分隔线和代码块，原文完整保留', Card => {
  const body = '---\nname: hidden-name\ndescription: **literal-description**\n---\n\n# 正文\n\n---\n\n```yaml\nname: visible-code\n```'
  const render = (mode: 'source' | 'rendered', text = body) => renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={{ name: 'demo', kind: 'skill', body: text }} /></ResourcePreviewModeContext.Provider>)
  for (const text of [body, body.replaceAll('\n', '\r\n')]) {
    const html = render('rendered', text)
    expect(html).toContain('name: hidden-name')
    expect(html).toContain('description: **literal-description**')
    expect(html).not.toContain('<strong>literal-description</strong>')
    expect(html).toContain('class="resource-preview-card__frontmatter"')
    expect(html).toContain('<h1>正文</h1>')
    expect(html).toContain('<hr/>')
    expect(html).toContain('visible-code')
  }
  expect(render('source')).toContain('hidden-name')
  expect(render('source')).toContain('**literal-description**')
  expect(render('rendered', '# 普通文档\n\nname: 普通正文')).toContain('name: 普通正文')
})

it.each(['source', 'rendered'] as const)('文本区开关反映默认模式 %s，仅 Markdown 显示', mode => {
  for (const Card of [EditResourcePreviewCard, OverviewResourcePreviewCard]) {
    const html = renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={{ name: 'demo', kind: 'skill', body: '# 内容' }} /></ResourcePreviewModeContext.Provider>)
    expect(html).toContain('role="switch"')
    expect(html).toContain(`aria-checked="${mode === 'rendered'}"`)
    const json = renderToStaticMarkup(<Card item={{ name: 'demo', kind: 'mcp', body: '{}' }} />)
    expect(json).not.toContain('role="switch"')
  }
})

it.each(['copy', 'symlink', 'link'] as const)('Skill 统一写入方式和条件链接字段 %s', mode => {
  const item = { name: 'demo', kind: 'skill' as const, status: { writeMode: mode, linkTarget: '/demo/target' } }
  const html = renderToStaticMarkup(<OverviewResourcePreviewCard item={item} />)
  expect(html).not.toContain('<dt>Access</dt>')
  expect(html).toContain(`<dt>Write mode</dt><dd>${mode === 'copy' ? 'copy' : 'link'}</dd>`)
  expect(html.includes('<dt>Link target</dt>')).toBe(mode !== 'copy')
  expect(item.status.writeMode).toBe(mode)
})

it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('Preset 直接展示分组列表，没有文本区和切换开关', Card => {
  const html = renderToStaticMarkup(<Card item={{ name: 'demo', kind: 'preset', body: '不应展示', preset: { agent: 'claude', note: 'easy use', resources: [{ id: 'skill/a', kind: 'skill', name: '技能 A' }, { id: 'plugin/b', kind: 'plugin', name: '插件 B' }] } }} />)
  expect(html).toContain('<dt>For</dt><dd>Claude</dd>')
  expect(html).toContain('<dt>Note</dt><dd>easy use</dd>')
  expect(html).toContain('<span>SKILL</span>')
  expect(html).toContain('<li>技能 A</li>')
  expect(html).toContain('<span>PLUGIN</span>')
  expect(html).not.toContain('resource-preview-card__text')
  expect(html).not.toContain('role="switch"')
  expect(html).not.toContain('不应展示')
})

it('Overview 隐藏管理和当前状态，项目路径显示到项目目录名', () => {
  const html = renderToStaticMarkup(<ResourcePreviewScopeContext.Provider value={{ agentId: 'claude', scope: 'project', projectPath: '/Users/demo/skilltest' }}><OverviewResourcePreviewCard item={{ name: 'demo', kind: 'skill', status: { path: '.claude/skills/demo' } }} /></ResourcePreviewScopeContext.Provider>)
  expect(html).not.toContain('Management')
  expect(html).not.toContain('Current status')
  expect(html).not.toContain('Modified')
  expect(html).toContain('skilltest/.claude/skills/demo')
})

it.each(['project', 'user'] as const)('MCP 在 %s 共用规则，仅保留配置 Path', scope => {
  const html = renderToStaticMarkup(<ResourcePreviewScopeContext.Provider value={{ agentId: 'claude', scope, projectPath: scope === 'project' ? '/demo/project' : '' }}><OverviewResourcePreviewCard item={{ name: 'mcp', kind: 'mcp', status: { writeMode: undefined, linkTarget: undefined, path: '.claude/settings.json' } }} /></ResourcePreviewScopeContext.Provider>)
  expect(html).toContain(scope === 'project' ? 'project/.claude/settings.json' : '~/.claude/settings.json')
  expect(html).not.toContain('<dt>Access</dt>')
  expect(html).not.toContain('<dt>Write mode</dt>')
  expect(html).not.toContain('<dt>Link target</dt>')
})

it('Instruction 状态仅保留 Path，正文仍正常展示', () => {
  const html = renderToStaticMarkup(<OverviewResourcePreviewCard item={{ name: 'demo', kind: 'instruction', body: '指令正文', status: { path: 'AGENTS.md' } }} />)
  expect(html).toContain('<dt>Path</dt>')
  expect(html).not.toContain('<dt>Access</dt>')
  expect(html).not.toContain('<dt>Current status</dt>')
  expect(html).not.toContain('<dt>Management</dt>')
  expect(html).toContain('指令正文')
})


it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('Instruction 共享预览隐藏资源元数据，原文和渲染均保留正文', Card => {
  const text = '---\nschemaVersion: "1.0"\nresourceId: instruction/demo\ntype: instruction\ncontentStats:\n  bodySizeBytes: 164\ntags: [Ageneat]\ndescription: "通用模板"\n---\n\n# 指令正文'
  for (const mode of ['source', 'rendered'] as const) {
    for (const document of [undefined, { text: text.replaceAll('\n', '\r\n'), truncated: false }]) {
      const html = renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={{ name: 'demo', kind: 'instruction', body: text }} document={document} /></ResourcePreviewModeContext.Provider>)
      expect(html).not.toContain('schemaVersion')
      expect(html).not.toContain('bodySizeBytes')
      expect(html).not.toContain('通用模板')
      expect(html).toContain('指令正文')
    }
  }
})


it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('空正文和仅有元数据的指令隐藏整个文本区', Card => {
  for (const body of ['', ' \t\r\n ', '---\nschemaVersion: "1.0"\nresourceId: instruction/empty\ntype: instruction\n---\n \t']) {
    for (const mode of ['source', 'rendered'] as const) {
      const html = renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={{ name: 'empty', kind: 'instruction', body }} /></ResourcePreviewModeContext.Provider>)
      expect(html).not.toContain('resource-preview-card__text')
      expect(html).not.toContain('role="switch"')
      expect(html).toContain('empty')
    }
  }
})


it.each([EditResourcePreviewCard, OverviewResourcePreviewCard])('新建 Instruction 无 schemaVersion 时仍隐藏信息头', Card => {
  const header = '---\nresourceId: instruction/23\ntype: instruction\nname: "用户级-23"\ndescription: ""\ntags: []\n---\n'
  for (const mode of ['source', 'rendered'] as const) {
    for (const body of ['', ' \n\t', '# 正文']) {
      const text = header + body
      const html = renderToStaticMarkup(<ResourcePreviewModeContext.Provider value={mode}><Card item={{ name: '用户级-23', kind: 'instruction' }} document={{ text, truncated: false }} /></ResourcePreviewModeContext.Provider>)
      expect(html).not.toContain('resourceId:')
      expect(html).not.toContain('tags:')
      expect(html.includes('resource-preview-card__text')).toBe(Boolean(body.trim()))
      if (body.trim()) expect(html).toContain(mode === 'rendered' ? '<h1>正文</h1>' : '# 正文')
    }
  }
})

it.each([
  [String.raw`\\?\C:\Users\demo\.codex\config.toml`, String.raw`C:\Users\demo\.codex\config.toml`],
  [String.raw`\\?\UNC\server\share\config.toml`, String.raw`\\server\share\config.toml`],
  ['/Users/demo/.codex/config.toml', '/Users/demo/.codex/config.toml'],
])('user previews show normal absolute paths without a spurious home prefix: %s', (path, expected) => {
  const html = renderToStaticMarkup(<ResourcePreviewScopeContext.Provider value={{ agentId: 'codex', scope: 'user', projectPath: '' }}><OverviewResourcePreviewCard item={{ name: 'mcp', kind: 'mcp', status: { path } }} /></ResourcePreviewScopeContext.Provider>)
  expect(html).toContain(`>${expected}</dd>`)
  expect(html).not.toContain('~/')
})

it('Library 定位入口只显示已匹配资源，Instruction 始终隐藏', () => {
  for (const kind of ['skill', 'mcp', 'plugin', 'preset', 'instruction'] as const) {
    const render = (libraryResourceId?: string) => renderToStaticMarkup(<ResourcePreviewLibraryContext.Provider value={async () => {}}><EditResourcePreviewCard item={{ name: 'demo', kind, libraryResourceId }} /></ResourcePreviewLibraryContext.Provider>)
    expect(render()).not.toContain('View in Library')
    expect(render(`${kind}/demo`).includes('View in Library')).toBe(kind !== 'instruction')
  }
})
