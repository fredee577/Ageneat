vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))
import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { ProjectOverview } from './project-overview'
import type { ProjectLibraryServices } from '../../../application/project-library'

it('Home 概览仅显示对应 Agent 的继承提示，隐藏全部配置入口', () => {
  const html = renderToStaticMarkup(<ProjectOverview
    project={{ id: 'home', agentId: 'claude', source: 'history', path: '/home/user', name: 'user', sessionIds: ['one'], sessionCount: 1, isHomeDirectory: true, managed: true }}
    services={{} as ProjectLibraryServices} onCustomConfig={vi.fn()} onSaved={vi.fn()} onNotice={vi.fn()}
  />)
  expect(html).toContain('Inherit claude User Scope Settings')
  expect(html).not.toContain('<button')
  expect(html).not.toContain('Fast Preset')
  expect(html).not.toContain('Use Previous Setup')
})

it('Skill 概览回显只读 Symlink 状态', async () => {
  const { ManagedResources } = await import('./project-overview')
  const html = renderToStaticMarkup(<ManagedResources resources={[{
    id: 'skill/demo', kind: 'skill', name: 'Demo', path: '', description: '', tags: [], estimatedTokens: 0,
    skillMode: 'symlink', skillMetrics: { skillTotalBytes: 100, preloadBytes: 20, fullLoadBytes: 80, extraFileCount: 0 },
  }]} />)
  expect(html).toContain('Mode')
  expect(html).toContain('project-preview-resource__symlink">Link</span>')
  expect(html).not.toContain('<input')
  expect(html).toContain('≈ 5 tokens')
  expect(html).toContain('project-preview-resource__size"><span class="empty-value">-</span></span>')
  expect(html).not.toContain('｜')
  const copyHtml = renderToStaticMarkup(<ManagedResources resources={[{
    id: 'skill/copy', kind: 'skill', name: 'Copy demo', path: '', description: '', tags: [], estimatedTokens: 0, skillMode: 'copy',
  }]} />)
  expect(copyHtml).toContain('project-preview-resource__symlink">Copy</span>')
  expect(copyHtml).toContain('project-preview-resource__size"><span class="empty-value">-</span></span>')
  expect(copyHtml).toContain('project-preview-resource__preload"><span class="empty-value">-</span></span>')
})

it('Preset 隐藏空分类，普通 Overview 保留空分类', async () => {
  const { ManagedResources } = await import('./project-overview')
  const resources = [{ id: 'mcp/demo', kind: 'mcp' as const, name: 'Demo', path: '', description: '', tags: [], estimatedTokens: 0 }]
  const html = renderToStaticMarkup(<ManagedResources resources={resources} hideEmpty />)
  expect(html).toContain('MCP')
  expect(html).toContain('Demo')
  expect(html).not.toContain('PLUGIN')
  expect(html).not.toContain('INSTRUCTION')
  expect(html).not.toContain('SKILL')
  expect(renderToStaticMarkup(<ManagedResources resources={[]} />)).toContain('PLUGIN')
  expect(renderToStaticMarkup(<ManagedResources resources={[]} hideEmpty />)).not.toContain('PLUGIN')
})


it('原生 Instruction 显示空状态和 Token，编辑按钮禁用且缺失时保留栏目', async () => {
  const { ManagedResources } = await import('./project-overview')
  const base = { kind: 'instruction' as const, description: '', tags: [], estimatedTokens: 300 }
  const resources = [
    { ...base, id: 'nativeInstruction/a', name: 'CLAUDE.md', path: '/project/CLAUDE.md', instructionFile: { empty: false } },
    { ...base, id: 'nativeInstruction/b', name: 'empty.md', path: '/project/empty.md', instructionFile: { empty: true } },
  ]
  const html = renderToStaticMarkup(<ManagedResources resources={resources} nativeInstructions />)
  expect(html).toContain('≈ 300 tokens')
  expect(html).toContain('empty</span>')
  expect(html).not.toContain('title="/project/CLAUDE.md"')
  expect(html.match(/disabled=""/g)).toHaveLength(2)
  expect(html).not.toContain('<a ')
  expect(renderToStaticMarkup(<ManagedResources resources={[]} nativeInstructions />)).toContain('INSTRUCTION')
  const template = { ...base, id: 'instruction/template', name: 'Template', path: '' }
  expect(renderToStaticMarkup(<ManagedResources resources={[template]} hideEmpty />)).toContain('Template')
  expect(renderToStaticMarkup(<ManagedResources resources={[template]} nativeInstructions />)).not.toContain('Template')
})

it('已管理项目和用户级 Overview 保留全部空资源标题，隐藏空分类的页面保持原行为', async () => {
  const { ManagedResources } = await import('./project-overview')
  const pluginControls = { plugins: [], busy: false, onToggle: vi.fn() }
  const agent = renderToStaticMarkup(<ManagedResources resources={[]} nativeInstructions />)
  const project = renderToStaticMarkup(<ManagedResources resources={[]} nativeInstructions pluginControls={pluginControls} />)
  const unmanaged = renderToStaticMarkup(<ManagedResources resources={[]} nativeInstructions pluginControls={pluginControls} hideEmpty />)
  for (const title of ['INSTRUCTION', 'SKILL', 'PLUGIN', 'MCP']) {
    expect(agent).toContain(title)
    expect(project).toContain(title)
    expect(unmanaged).not.toContain(title)
  }
})

it('失效项目显示针对性原因，不展示通用加载错误或配置入口', () => {
  for (const [pathStatus, message] of [['missing', 'Project folder not found'], ['invalid', 'not a valid project folder'], ['unreadable', 'Could not access the project folder']] as const) {
    const html = renderToStaticMarkup(<ProjectOverview project={{ id: 'missing', agentId: 'codex', source: 'history', path: '/', name: '/', sessionIds: [], sessionCount: 0, pathStatus }} services={{} as ProjectLibraryServices} onCustomConfig={vi.fn()} onSaved={vi.fn()} onNotice={vi.fn()} />)
    expect(html).toContain(message)
    expect(html).not.toContain('Could not load projects.')
    expect(html).not.toContain('Fast Preset')
  }
})

it('项目 Plugin 使用组件库 Switch 回显原生启用状态，Preset 保持只读', async () => {
  const { ManagedResources } = await import('./project-overview')
  const html = renderToStaticMarkup(<ManagedResources resources={[]} pluginControls={{ busy: false, onToggle: vi.fn(), plugins: [
    { identifier: 'on', name: 'Enabled plugin', enabled: true, filePath: '.codex/config.toml', hash: 'hash' },
    { identifier: 'off', name: 'Disabled plugin', enabled: false, filePath: '.codex/config.toml', hash: 'hash' },
  ] }} />)
  expect(html.match(/role="switch"/g)).toHaveLength(2)
  expect(html).toContain('aria-checked="true"')
  expect(html).toContain('aria-checked="false"')
  expect(html).toContain('toggle-switch__thumb')
  expect(renderToStaticMarkup(<ManagedResources resources={[]} />)).not.toContain('role="switch"')
})

it('自动发现按资源显示状态，不提供 Retry，不重复已有 Lock 行', async () => {
  const { ManagedResources } = await import('./project-overview')
  const html = renderToStaticMarkup(<ManagedResources hideEmpty resources={[]} autoImports={{ issues: [{ kind: 'mcp', path: '.mcp.json', reason: 'invalidConfig' }], rows: [
    { kind: 'skill', name: 'new-skill', path: 'skill/new', resourceId: 'skill/new', status: 'notInLibrary' },
    { kind: 'skill', name: 'busy-skill', path: 'skill/busy', resourceId: 'skill/busy', status: 'importing' },
    { kind: 'mcp', name: 'added-mcp', path: '.mcp.json', resourceId: 'mcp/added', status: 'added' },
    { kind: 'mcp', name: 'failed-mcp', path: '.mcp.json', resourceId: 'mcp/failed', status: 'failed', error: 'writeFailed' },
  ] }} />)
  expect(html).toContain('Not in Library'); expect(html).toContain('Importing…'); expect(html).toContain('Added to Library'); expect(html).toContain('Import failed')
  expect(html).not.toContain('Retry'); expect(html).toContain('hover-info')
  const empty = renderToStaticMarkup(<ManagedResources hideEmpty resources={[]} autoImports={{ rows: [], issues: [] }} />)
  expect(empty).not.toContain('Import failed'); expect(empty).not.toContain('SKILL'); expect(empty).not.toContain('MCP')
})

it('项目 Overview 按 Lock 标识未纳管资源，入库成功不代表纳管，Preset 不显示标识', async () => {
  const { ManagedResources } = await import('./project-overview')
  const props = {
    resources: [],
    autoImports: { issues: [], rows: [{ kind: 'skill' as const, name: 'demo', path: '.codex/skills/demo', resourceId: 'skill/demo', status: 'added' as const }] },
    pluginControls: { busy: false, onToggle: vi.fn(), plugins: [
      { identifier: 'one@test', name: 'one', enabled: true, filePath: '', hash: '', managed: true },
      { identifier: 'two@test', name: 'two', enabled: false, filePath: '', hash: '', managed: false },
    ] },
  }
  const html = renderToStaticMarkup(<ManagedResources {...props} showLockIndicators />)
  expect(html.match(/class="resource-lock-indicator"/g)).toHaveLength(2)
  expect(html).toContain('Added to Library')
  expect(renderToStaticMarkup(<ManagedResources {...props} />)).not.toContain('resource-lock-indicator')
})

it('共用 Overview 先保留 Lock 顺序，再追加未纳管项，入库成功不改变排序或管理状态', async () => {
  const { ManagedResources } = await import('../../components/configuration-overview')
  const html = renderToStaticMarkup(<ManagedResources hideEmpty showLockIndicators hasProjectLock resources={['z-managed', 'b-managed'].map(name => ({ id: `skill/${name}`, kind: 'skill' as const, name, path: '', description: '', tags: [], estimatedTokens: 0 }))} autoImports={{ rows: ['a-native', 'c-native', 'b-managed'].map(name => ({ resourceId: `skill/${name}`, kind: 'skill' as const, name, path: `skills/${name}`, status: 'added' as const })), issues: [] }} />)
  expect(html.indexOf('z-managed')).toBeLessThan(html.indexOf('b-managed'))
  expect(html.indexOf('b-managed')).toBeLessThan(html.indexOf('a-native'))
  expect(html.indexOf('a-native')).toBeLessThan(html.indexOf('c-native'))
  expect(html.match(/is-added/g)).toHaveLength(2)
})
