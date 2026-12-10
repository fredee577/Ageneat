import '../../i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentCard } from './agent-card'
import type { UserPluginOverview } from '../../../application/user-plugin'

const props = { id: 'codex' as const, name: 'Codex', logo: '/logo.svg', active: true, loadOverview: undefined, pluginServices: undefined, onSelect: () => {} }
it('空资源显示 × 0，安装标签仅显示已安装版本', () => {
  const html = renderToStaticMarkup(<AgentCard {...props} resources={[]} plugins={{ plugins: [], issues: [], incomplete: false }} installation={{ configRoot: '/root', editions: { cli: { installed: true, version: null, manualAdjust: false }, desktop: { installed: false, version: null, manualAdjust: false } } }} />)
  expect(html.match(/× 0/g)).toHaveLength(3)
  expect(html).toContain('CLI')
  expect(html).not.toContain('Desktop')
})
it('显示 Instruction tokens 和 Plugin 启用数，不把未知状态计为启用', () => {
  const html = renderToStaticMarkup(<AgentCard {...props} resources={[{ id: 'instruction/test', kind: 'instruction', name: 'test', path: '', description: '', tags: [], estimatedTokens: 140 }]} plugins={{ plugins: [{ enabled: true }, { enabled: false }, { enabled: null }], issues: [], incomplete: false } as unknown as UserPluginOverview} />)
  expect(html).toContain('140 tokens')
  expect(html).toContain('agents-card__enabled">1</span> / 3')
})
it('未加载的统计不伪装成零', () => {
  const html = renderToStaticMarkup(<AgentCard {...props} />)
  expect(html.match(/class="empty-value"/g)).toHaveLength(3)
  expect(html).not.toContain('× 0')
})

it('未选中卡片仍使用最近的 Plugin 状态，切卡不回退到未加载', () => {
  const plugins = { plugins: [{ enabled: true }, { enabled: false }], issues: [], incomplete: false } as unknown as UserPluginOverview
  const selected = renderToStaticMarkup(<AgentCard {...props} plugins={plugins} />)
  const unselected = renderToStaticMarkup(<AgentCard {...props} active={false} plugins={plugins} />)
  expect(selected).toContain('agents-card__enabled">1</span> / 2')
  expect(unselected).toContain('agents-card__enabled">1</span> / 2')
})

it('Instruction 和 Skill 统计不随卡片选中状态清空', () => {
  const resources = [{ id: 'instruction/demo', kind: 'instruction' as const, name: 'Demo', path: '', description: '', tags: [], estimatedTokens: 123 }, { id: 'skill/demo', kind: 'skill' as const, name: 'Demo', path: '', description: '', tags: [], estimatedTokens: 0 }]
  for (const active of [true, false]) {
    const html = renderToStaticMarkup(<AgentCard {...props} active={active} resources={resources} />)
    expect(html).toContain('123 tokens')
    expect(html).toContain('× 1')
  }
})

it('紧凑卡片仅显示原 logo，并保留名称供辅助技术识别', () => {
  const html = renderToStaticMarkup(<AgentCard {...props} compact />)
  expect(html).toContain('is-compact')
  expect(html).toContain('aria-label="Codex"')
  expect(html).toContain('src="/logo.svg"')
  expect(html).toContain('agents-card__body" aria-hidden="true"')
  expect(html).toContain('agents-card__name" aria-hidden="true"')
  expect(html).toContain('agents-card__editions" aria-hidden="true"')
})
