import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DiscoveryResults } from './discovery-results'
import { agentConfig } from '../../../app/agent-config'
import type { DiscoveredAgent } from '../../../application/find-installed-agents'
import { enUs } from '../../i18n/en-us'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key.split('.').reduce<unknown>((value, part) => (value as Record<string, unknown>)[part], enUs) }) }))
const agent: DiscoveredAgent = { agentId: 'codex', supported: true, configRoot: null, targetRoot: '~/.codex', editions: { cli: { installed: true, version: null, manualAdjust: false }, desktop: { installed: false, version: null, manualAdjust: false } } }
const props = { agents: [agent], config: agentConfig, finding: false, saving: false, canStart: true, onChange: vi.fn(), onStart: vi.fn() }

describe('Finding result presentation', () => {
  it('shows disabled placeholders and target directory while finding', () => {
    const html = renderToStaticMarkup(<DiscoveryResults {...props} finding />)
    expect(html).toContain('finding...')
    expect(html.match(/disabled=""/g)).toHaveLength(2)
    expect(html).toContain('~/.codex')
    expect(html).not.toContain('START SCAN')
    expect(html.match(/agent-picker__trigger/g)).toHaveLength(2)
    expect(html.match(/>-<\/span>/g)).toHaveLength(2)
  })
  it('keeps uninstalled selection editable and distinguishes root failure', () => {
    const html = renderToStaticMarkup(<DiscoveryResults {...props} />)
    expect(html).toContain('Check the results')
    expect(html).toContain('not found')
    expect(html).not.toContain('disabled=""')
    expect(html).toContain('>Uninstalled</span>')
  })
  it('has no dropdown for an unsupported edition', () => {
    const html = renderToStaticMarkup(<DiscoveryResults {...props} config={{ schemaVersion: 2, agents: { codex: { resources: {}, info: { name: 'Codex', logo: '/asset/agentlogo/openai.svg', editions: ['cli'] } } } }} />)
    expect(html.match(/agent-picker__trigger/g)).toHaveLength(1)
    expect(html).not.toContain('<select')
    expect(html).toContain('<span class="discovery-results__unsupported">Unsupported</span>')
  })
})

it('结果依次展示，未揭示单元格保持占位且结束前禁止交互', () => {
  const html = renderToStaticMarkup(<DiscoveryResults {...props} agents={[{ ...agent, agentId: 'claude' }, agent]} revealedCount={1} />)
  expect(html.match(/>-<\/span>/g)).toHaveLength(2)
  expect(html.match(/disabled=""/g)).toHaveLength(3)
  expect(html).not.toContain('START SCAN')
  expect(html).toContain('Check the results')
})
