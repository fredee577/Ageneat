import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { AgentApiOverview } from './agent-api-overview'
import type { AgentApiSettingsServices } from '../../../application/agent-api-settings'
vi.mock('../../../app/development-diagnostics', () => ({ isDevelopmentDiagnostics: false }))

it('项目模式不展示官方订阅，且复用单槽位入口；用户模式保持三槽位', () => {
  const services = { setup: () => ({ officialLogin: true }) } as unknown as AgentApiSettingsServices
  const props = { agentId: 'claude', agent: { name: 'Claude', logo: '' }, services }
  const project = renderToStaticMarkup(<AgentApiOverview {...props} projectPath="/demo/project" />)
  expect(project).not.toContain('Official subscription')
  expect(project).toContain('+ Project-specific API key ( 0 / 1 )')
  const user = renderToStaticMarkup(<AgentApiOverview {...props} />)
  expect(user).toContain('Official subscription')
  expect(user).toContain('+ API key ( 0 / 3 )')
})
