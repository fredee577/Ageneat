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
  expect(html.match(/—/g)).toHaveLength(3)
  expect(html).not.toContain('× 0')
})
