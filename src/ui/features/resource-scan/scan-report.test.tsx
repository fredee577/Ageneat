import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { ScanReportView } from './scan-report'

const renderState = vi.hoisted(() => ({ index: 0, detail: null as { kind: 'plugin'; source: 'agent'; agentId: 'codex' } | null, mode: null as 'neat' | 'custom' | null, options: undefined as { excludeSmallInstructions: boolean; excludeInstructions: boolean } | undefined }))
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return { ...react, useState: (initial: unknown) => {
    const index = renderState.index++
    return react.useState(index === 0 && renderState.detail ? renderState.detail : index === 1 && renderState.mode ? renderState.mode : index === 2 && renderState.options ? renderState.options : initial)
  } }
})
afterEach(() => { renderState.index = 0; renderState.detail = null; renderState.mode = null; renderState.options = undefined })

const reveal = async () => ({ ok: true as const, value: undefined })
const report = { agentId: 'codex' as const, rootAvailable: true, resources: [], skippedPaths: [] }

describe('只读扫描结果展示', () => {
  it('仅展示四类资源占位符，不显示 API Key、零数量和零 token', () => {
    const html = renderToStaticMarkup(<ScanReportView reports={[{ report }]} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    expect(html.match(/<span class="scan-summary-empty">—<\/span>/g)).toHaveLength(4)
    expect(html).not.toContain('API key')
    expect(html).not.toContain('apiKey')
    expect(html).not.toContain('×0')
    expect(html).not.toContain('0 tokens')
  })

  it('整类禁用的 Instruction 在等待扫描时已有占位，其他待扫描类别保持留白', () => {
    const html = renderToStaticMarkup(<ScanReportView scanning reports={[{ report, visibleKinds: [], skippedKinds: ['instruction'], activeKind: 'skill' }]} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    const row = html.slice(html.indexOf('codex'))
    expect(row.match(/class="scan-summary-empty">—/g)).toHaveLength(1)
    expect(row).not.toContain('<strong')
    expect(row.match(/is-waiting/g)).toHaveLength(1)
    expect(html).toContain('scan-report-status')
    expect(html).toContain('backup-spinner')
  })

  it('跳过与失败注明来源，使用汇总弹窗', () => {
    const html = renderToStaticMarkup(<ScanReportView reports={[{ report: { ...report, skippedPaths: ['/outside'] }, error: { code: 'scanFailed', params: {} } }]} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    expect(html).toContain('<strong>codex</strong>:')
    expect(html).toContain('1 paths were skipped during scanning.')
    expect(html).toContain('The resource scan could not be completed.')
    expect(html).toContain('role="dialog"')
    expect(html).not.toContain('outside the user directory')
  })

  it('共享资源扫描开始时保留 Agent 行，让用户预览完整扫描范围', () => {
    const html = renderToStaticMarkup(<ScanReportView onOrganize={vi.fn()} reports={[{ report, activeKind: 'skill', visibleKinds: [] }]} scanning sharedSkillScanning sharedSkillReport={{ sourceId: 'agentsSharedSkills', agentsRootAvailable: true, resources: [], skippedPaths: [], symlinkPaths: [] }} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    expect(html.match(/is-scanning/g)).toHaveLength(1)
    expect(html.match(/class="scan-summary-row"/g)).toHaveLength(1)
    expect(html).toContain('codex')
  })

  it('后续 Agent 按资源依次高亮，仅显示已完成的数量', () => {
    const html = renderToStaticMarkup(<ScanReportView onOrganize={vi.fn()} scanning reports={[{ report: { ...report, agentId: 'claude' } }, { report, activeKind: 'skill', visibleKinds: ['instruction'] }]} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    expect(html.match(/is-scanning/g)).toHaveLength(1)
    expect(html.match(/is-waiting/g)).toHaveLength(1)
    const codex = html.slice(html.indexOf('codex'))
    expect(codex.match(/class="scan-summary-empty"/g)).toHaveLength(1)
  })
  it('沿用原资源列展示 Codex，不增加状态或整理入口', () => {
    const html = renderToStaticMarkup(<ScanReportView onOrganize={vi.fn()} reports={[{ report }]} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    expect(html).toContain('codex')
    expect(html).not.toContain('You can view scan details')
    expect(html).toContain('openai.svg')
    expect(html).not.toContain('scan-warning')
    expect(html).not.toContain('Read-only scan complete')
    expect(html).not.toContain('Back to agents')
    expect(html).not.toContain('Scan scope:')
    expect(html).not.toContain('organize-mode-picker')
    expect(html).not.toContain('organize-next-button')
  })

  it('在同一表格展示多个 Agent，不依赖 picker 或共享扫描状态', () => {
    const html = renderToStaticMarkup(<ScanReportView onOrganize={vi.fn()} reports={[{ report }, { report: { ...report, agentId: 'claude' } }]} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    expect(html).toContain('claude')
    expect(html).toContain('codex')
    expect(html.match(/class="scan-summary-row"/g)).toHaveLength(2)
  })

  it('完整能力 Adapter 扫描完成后要求用户选择整理 mode，扫描途中不开放', () => {
    const props = { reports: [{ report: { ...report, agentId: 'claude' as const, resources: [{
      kind: 'instruction' as const,
      id: 'instruction:test',
      name: 'CLAUDE.md',
      type: 'main' as const,
      importOrigin: null,
      fullLoadBytes: 1,
      fullLoadTokens: 1,
      sourcePath: '/Users/test/.claude/CLAUDE.md',
      resolvedPath: '/Users/test/.claude/CLAUDE.md',
    }] } }], organizeAgentIds: ['claude' as const], onRevealLocalFile: reveal, onRevealSharedSkillFile: reveal, onOrganize: vi.fn() }
    const completedHtml = renderToStaticMarkup(<ScanReportView {...props} />)
    expect(completedHtml).toContain('organize-mode-picker')
    expect(completedHtml).not.toContain('organize-mode-option is-selected')
    expect(completedHtml).toContain('organize-next-button" type="button" disabled=""')
    expect(renderToStaticMarkup(<ScanReportView {...props} scanning />)).not.toContain('organize-mode-picker')
    for (const phase of [{ scanning: true }, { checking: true }, { sharedSkillScanning: true }]) {
      const html = renderToStaticMarkup(<ScanReportView {...props} {...phase} />)
      expect(html).not.toContain('organize-mode-picker')
      const cards = html.match(/<button[^>]*class="scan-summary-card[^>]*>/g) ?? []
      expect(cards.length).toBeGreaterThan(0)
      expect(cards.every(card => card.includes('disabled=""'))).toBe(true)
    }
    expect(completedHtml).toMatch(/class="scan-summary-card" type="button">/)

  })

  it('扫描中不预选整理 mode 或资源', () => {
    const html = renderToStaticMarkup(<ScanReportView
      scanning
      reports={[{ report: { ...report, resources: [{
        kind: 'skill',
        id: 'skill/test',
        name: 'Test',
        description: null,
        sourcePath: '/Users/test/.codex/skills/test/SKILL.md',
        resolvedPath: '/Users/test/.codex/skills/test/SKILL.md',
        preloadBytes: 0,
        preloadTokens: 0,
        extraFileBytes: 0,
        extraFileCount: 0,
        fullLoadBytes: 0,
        fullLoadTokens: 0,
      }] } }]}
      organizeAgentIds={['codex']}
      onOrganize={vi.fn()}
      onRevealLocalFile={reveal}
      onRevealSharedSkillFile={reveal}
    />)
    expect(html).not.toContain('organize-mode-option is-selected')
    expect(html).not.toContain('scan-summary-card is-selected')
    expect(html).not.toContain('is-custom-selected')
  })

  it('扫描完成后的 Library 比对显示 checking 状态', () => {
    const html = renderToStaticMarkup(<ScanReportView
      checking
      scanning
      reports={[{ report }]}
      onOrganize={vi.fn()}
      onRevealLocalFile={reveal}
      onRevealSharedSkillFile={reveal}
    />)
    expect(html).toContain('Checking')
    expect(html).toContain('class="loading-dots"')
  })

  it('单个资源类别扫描失败时显示原因，但保留其他扫描结果', () => {
    const html = renderToStaticMarkup(<ScanReportView
      reports={[{ report, failures: [{ kind: 'plugin', phase: 'nativeScan', error: { code: 'pathOutOfBounds', params: {} } }] }]}
      organizeAgentIds={['codex']}
      onOrganize={vi.fn()}
      onRevealLocalFile={reveal}
      onRevealSharedSkillFile={reveal}
    />)
    expect(html).toContain('scan-summary-card is-failed')
    expect(html).toContain('Failed')
    expect(html).toContain('The target path is outside the allowed boundary.')
  })

  it('没有可整理资源时允许跳过整理继续初始化', () => {
    const html = renderToStaticMarkup(<ScanReportView
      reports={[{ report, failures: [{ kind: 'plugin', phase: 'nativeScan', error: { code: 'scanFailed', params: {} } }] }]}
      organizeAgentIds={['codex']}
      onOrganize={vi.fn()}
      onRevealLocalFile={reveal}
      onRevealSharedSkillFile={reveal}
      onSkipOrganize={vi.fn()}
    />)
    expect(html).toContain('Continue without organize')
    expect(html).not.toContain('organize-mode-picker')
  })
})


describe('Neat 排除选项展示', () => {
  const props = {
    reports: [{ report: { ...report, resources: [{ kind: 'instruction' as const, id: 'instruction:test', name: 'Test', type: 'main' as const, importOrigin: null, sourcePath: '/test', resolvedPath: '/test', fullLoadBytes: 4000, fullLoadTokens: 1000 }] } }],
    organizeAgentIds: ['codex' as const], onOrganize: vi.fn(), onRevealLocalFile: reveal, onRevealSharedSkillFile: reveal,
  }
  it('勾选排除小 Instruction 后禁用下一步', () => {
    renderState.mode = 'neat'
    renderState.options = { excludeSmallInstructions: true, excludeInstructions: false }
    const html = renderToStaticMarkup(<ScanReportView {...props} />)
    expect(html).toContain('neat-mode-options')
    expect(html).toContain('Exclude instruction &lt; 1500 tokens')
    expect(html.match(/type="checkbox" checked=""/g)).toHaveLength(1)
    expect(html).not.toContain('scan-summary-card is-selected')
    expect(html).toContain('organize-next-button" type="button" disabled=""')
  })
  it('默认两个都不选，保留 Instruction 并允许继续', () => {
    renderState.mode = 'neat'
    renderState.options = undefined
    const html = renderToStaticMarkup(<ScanReportView {...props} />)
    expect(html).toContain('scan-summary-card is-selected')
    expect(html).not.toContain('organize-next-button" type="button" disabled=""')
  })
  it('Custom 不展示排除选项，仍允许独立选择 Instruction', () => {
    renderState.mode = 'custom'
    const html = renderToStaticMarkup(<ScanReportView {...props} />)
    expect(html).not.toContain('neat-mode-options')
    expect(html).toContain('scan-summary-selection')
  })
})

it('缺目录仅显示合并提示行，没有资源卡片或错误弹窗，允许完成初始化', () => {
  const html = renderToStaticMarkup(<ScanReportView reports={[{ report: { ...report, rootAvailable: false }, configRootMissing: true }]} onCompleteInitialization={vi.fn()} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
  expect(html).toContain('config root missing')
  expect(html).toContain('Complete initialization')
  expect(html).not.toContain('scan-summary-card')
  expect(html).not.toContain('organize-mode-picker')
  expect(html).not.toContain('backup-spinner')
  expect(html).not.toContain('role="dialog"')
})

it('混合结果保留正常资源行，不提供直接完成入口', () => {
  const html = renderToStaticMarkup(<ScanReportView reports={[{ report, configRootMissing: true }, { report: { ...report, agentId: 'claude' } }]} organizeAgentIds={['claude']} onCompleteInitialization={vi.fn()} onSkipOrganize={vi.fn()} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
  expect(html).toContain('config root missing')
  expect(html.match(/class="scan-summary-card/g)).toHaveLength(4)
  expect(html).not.toContain('Complete initialization')
})

it('保存完成状态期间禁用完成按钮，扫描中不展示完成入口', () => {
  const props = { reports: [{ report, configRootMissing: true }], onCompleteInitialization: vi.fn(), onOrganize: vi.fn(), onRevealLocalFile: reveal, onRevealSharedSkillFile: reveal }
  const html = renderToStaticMarkup(<ScanReportView {...props} completingInitialization />)
  expect(html).toMatch(/disabled=""[^>]*>Complete initialization/)
  renderState.index = 0
  expect(renderToStaticMarkup(<ScanReportView {...props} scanning />)).not.toContain('Complete initialization')
})

it('Custom 未选整理范围时，有可静默入库资源仍允许继续', () => {
  renderState.mode = 'custom'
  const html = renderToStaticMarkup(<ScanReportView
    reports={[{ report: { ...report, resources: [{ kind: 'mcp', id: 'mcp/example', name: 'example', description: null, sourcePath: '/home/.codex/config.toml', resolvedPath: '/home/.codex/config.toml', transport: 'stdio' }] } }]}
    organizeAgentIds={['codex']} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal}
  />)
  expect(html).not.toContain('organize-next-button" type="button" disabled=""')
})


it('打开的详情使用最新报告更新 NEW 标签，资源移除后也不保留旧行', () => {
  renderState.detail = { kind: 'plugin', source: 'agent', agentId: 'codex' }
  const plugin = { id: 'plugin:demo', kind: 'plugin' as const, name: 'demo', description: null, enabled: true, marketplace: 'test', scope: 'user', version: null, agentCount: 0, hookFileCount: 0, mcpCount: 0, skillCount: 0, sourcePath: '/demo', resolvedPath: '/demo' }
  const render = (resources: import('../../../contracts/scan-result').ScanResource[]) => {
    renderState.index = 0
    const html = renderToStaticMarkup(<ScanReportView reports={[{ report: { ...report, resources } }]} onOrganize={vi.fn()} onRevealLocalFile={reveal} onRevealSharedSkillFile={reveal} />)
    return html.slice(html.indexOf('scan-detail-backdrop'))
  }
  expect(render([plugin])).not.toContain('scan-resource-new')
  expect(render([{ ...plugin, libraryStatus: 'new' }])).toContain('scan-resource-new')
  expect(render([{ ...plugin, libraryStatus: 'existing' }])).not.toContain('scan-resource-new')
  expect(render([])).not.toContain('scan-resource-name')
})
