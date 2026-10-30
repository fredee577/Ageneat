import '../../i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { AgentsPage, type AgentsPageProps } from './agents-page'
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
