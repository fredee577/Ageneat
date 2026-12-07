import '../../i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { AgentsPage, insertAgentCard, type AgentsPageProps } from './agents-page'
import { agentConfig } from '../../../app/agent-config'
vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))

const props: AgentsPageProps = {
  config: agentConfig,
  load: async () => ({ ok: true, value: {} }),
  refreshAgents: async () => ({ ok: true, value: {} }),
  checkLatestVersion: async () => ({ status: 'unsupported' }),
  onRevealConfigRoot: async () => true,
  backupDirectory: null,
  onOpenBackupDirectory: async () => ({ ok: true, value: undefined }),
}
it('无有效 Agent 时仍保留可用刷新入口，检测中禁用并显示旋转图标', () => {
  const html = renderToStaticMarkup(<AgentsPage {...props} activeAgentIds={[]} discoveryBusy />)
  expect(html).toContain('aria-label="Refresh Agent detection"')
  expect(html).toContain('aria-busy="true"')
  expect(html).toContain('is-checking')
  expect(html).toContain('disabled=""')
  expect(html).not.toContain('agents-card__heading')
})
it('未安装的旧选择不加载配置服务，列表只显示有效 Agent', () => {
  const pluginServices = vi.fn(() => ({}))
  const html = renderToStaticMarkup(<AgentsPage {...props} activeAgentIds={['claude']} initialAgentId="codex" pluginServices={pluginServices} />)
  expect(html.match(/agents-card__heading/g)).toHaveLength(1)
  expect(pluginServices).not.toHaveBeenCalled()
})

it('卡片插入支持向前和向后移动，保留暂未检测到的 Agent 顺序', () => {
  expect(insertAgentCard(['claude','codex','piAgent'], ['claude','codex','piAgent','hidden'], 'claude','codex',true)).toEqual(['codex','claude','piAgent','hidden'])
  expect(insertAgentCard(['claude','codex','piAgent'], [], 'piAgent','claude',false)).toEqual(['piAgent','claude','codex'])
  expect(insertAgentCard(['claude','codex'], ['claude','codex'], 'claude','unknown',true)).toEqual(['claude','codex'])
})
it('恢复保存的紧凑模式与排序，同时保留展开按钮', () => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({compact:true, order:['codex','claude']}) })
  try {
    const html = renderToStaticMarkup(<AgentsPage {...props} activeAgentIds={['claude','codex']} />)
    expect(html).toContain('agents-layout is-compact')
    expect(html).toContain('Expand Agent cards')
    expect(html.indexOf('data-agent-id="codex"')).toBeLessThan(html.indexOf('data-agent-id="claude"'))
    expect(html).not.toContain('agents-card__metrics')
  } finally { vi.unstubAllGlobals() }
})
