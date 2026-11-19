import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { DoneStep } from './done-step'
import type { SessionLoadSummary } from '../../../application/session-load-summary'

function render(delta: number | null) {
  const summary: SessionLoadSummary = { agentId: 'claude', instructionBaselineTokens: 100, instructionDeltaTokens: delta, skillRemovedCount: 0, mcpDisabledCount: 0, pluginDisabledCount: 0 }
  return renderToStaticMarkup(<DoneStep summaries={[summary]} onEnter={vi.fn()} onStartAgeneat={vi.fn()} />)
}

it('完成页区分减少、增加、零和未知，沿用原有标题样式', () => {
  expect(render(-20)).toContain('Now, every new session will start lighter!')
  expect(render(-20)).toContain('−20 tokens')
  for (const delta of [0, 20, null]) expect(render(delta)).toContain('Initialization complete')
  expect(render(20)).toContain('+20 tokens')
  expect(render(0)).toContain('<span>0</span>')
  expect(render(null)).toContain('<span><span class="empty-value">-</span></span>')
  expect(render(0)).toContain('EST. TOKENS')
  expect(render(0)).toContain('class="done-heading"')
})
