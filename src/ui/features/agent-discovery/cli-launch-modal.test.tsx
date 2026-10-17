import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { CliLaunchModal } from './cli-launch-modal'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en-US' }, t: (key: string) => key }) }))

it('多个启动异常汇总到一个 Modal，每项提供提示词及备用命令复制入口', () => {
  const warnings = (['claude', 'codex'] as const).map(agentId => ({
    agentId, executablePath: `/Applications/${agentId}`, fallbackCommand: `'/Applications/${agentId}'`,
    launch: { command: agentId, status: 'commandNotFound' as const, commandPath: null, checkedAt: '2026-10-02T08:00:00Z' },
  }))
  const html = renderToStaticMarkup(<CliLaunchModal warnings={warnings} onClose={() => {}} />)
  expect(html.match(/role="dialog"/g)).toHaveLength(1)
  expect(html.match(/aria-label="initialization.cliLaunch.copyPrompt"/g)).toHaveLength(2)
  expect(html.match(/aria-label="initialization.cliLaunch.copyFallback"/g)).toHaveLength(2)
  expect(html.match(/class="text-display"/g)).toHaveLength(4)
  expect(html).not.toContain('<pre>')
  expect(html).toContain('/Applications/codex')
  expect(html).toContain('initialization.cliLaunch.confirm')
})
