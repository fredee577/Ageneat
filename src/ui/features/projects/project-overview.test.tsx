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
  expect(html).toContain('Symlink')
  expect(html).toContain('alt="Symlink: Demo"')
  expect(html).not.toContain('<input')
  expect(html).toContain('≈ 5 tokens')
  expect(html).not.toContain('｜')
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


it('原生 Instruction 显示空状态和 Token，编辑按钮禁用且缺失时隐藏栏目', async () => {
  const { ManagedResources } = await import('./project-overview')
  const base = { kind: 'instruction' as const, description: '', tags: [], estimatedTokens: 300 }
  const resources = [
    { ...base, id: 'nativeInstruction/a', name: 'CLAUDE.md', path: '/project/CLAUDE.md', instructionFile: { empty: false } },
    { ...base, id: 'nativeInstruction/b', name: 'empty.md', path: '/project/empty.md', instructionFile: { empty: true } },
  ]
  const html = renderToStaticMarkup(<ManagedResources resources={resources} nativeInstructions />)
  expect(html).toContain('≈ 300 tokens')
  expect(html).toContain('empty</span>')
  expect(html).toContain('title="/project/CLAUDE.md"')
  expect(html.match(/disabled=""/g)).toHaveLength(2)
  expect(html).not.toContain('<a ')
  expect(renderToStaticMarkup(<ManagedResources resources={[]} nativeInstructions />)).not.toContain('INSTRUCTION')
  const template = { ...base, id: 'instruction/template', name: 'Template', path: '' }
  expect(renderToStaticMarkup(<ManagedResources resources={[template]} hideEmpty />)).toContain('Template')
  expect(renderToStaticMarkup(<ManagedResources resources={[template]} nativeInstructions />)).not.toContain('Template')
})

it('失效项目显示针对性原因，不展示通用加载错误或配置入口', () => {
  for (const [pathStatus, message] of [['missing', 'Project folder not found'], ['invalid', 'not a valid project folder'], ['unreadable', 'Could not access the project folder']] as const) {
    const html = renderToStaticMarkup(<ProjectOverview project={{ id: 'missing', agentId: 'codex', source: 'history', path: '/', name: '/', sessionIds: [], sessionCount: 0, pathStatus }} services={{} as ProjectLibraryServices} onCustomConfig={vi.fn()} onSaved={vi.fn()} onNotice={vi.fn()} />)
    expect(html).toContain(message)
    expect(html).not.toContain('Could not load projects.')
    expect(html).not.toContain('Fast Preset')
  }
})
