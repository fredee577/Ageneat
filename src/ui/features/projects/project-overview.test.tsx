import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { ProjectOverview } from './project-overview'
import type { ProjectLibraryServices } from '../../../application/project-library'

it('Home 概览仅显示对应 Agent 的继承提示，隐藏全部配置入口', () => {
  const html = renderToStaticMarkup(<ProjectOverview
    project={{ id: 'home', agentId: 'claude', source: 'history', path: '/home/user', name: 'user', sessionIds: ['one'], sessionCount: 1, isHomeDirectory: true, managed: true }}
    services={{} as ProjectLibraryServices} onCustomConfig={vi.fn()} onReusePreviousSetup={vi.fn()} onSaved={vi.fn()} onNotice={vi.fn()}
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
