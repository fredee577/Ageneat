import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { FailureCount } from '../../components/failure-count'
import { OrganizeIssuesModal } from './organize-issues-modal'
import { applyExecutionOutcomes } from './backup-step'
import { organizeItem } from '../../../contracts/organize-report'

describe('整理反馈展示', () => {
  it('标题徽标只展示失败数字，零失败不显示', () => {
    expect(renderToStaticMarkup(<FailureCount count={0} />)).toBe('')
    const html = renderToStaticMarkup(<FailureCount count={2} />)
    expect(html).toContain('>2</span>')
    expect(html).not.toContain('>Failed')
  })

  it('同名资源按 Agent 隔离状态，预检失败行仍然可见', () => {
    const claude = organizeItem('mcp', 'claudeCli', '.claude.json', 'same')
    const codex = organizeItem('mcp', 'codexCli', '.codex/config.toml', 'same')
    const rows = applyExecutionOutcomes([{ id: claude.itemId, cells: ['same'], status: 'done' }], [{ ...claude, status: 'done' }, { ...codex, status: 'failed' }], true)
    expect(rows.map((row) => row.status)).toEqual(['done', 'failed'])
    expect(rows[1].cells[0]).toBe('same')
  })

  it('不以结果 outcome 补回无操作的既有资源', () => {
    const plugin = organizeItem('plugin', 'codexCli', '.codex/plugins/cache/openai/browser/1', 'browser@openai')
    const apiKey = organizeItem('apiKey', 'codexCli', '.codex/config.toml', 'openai')
    const rows = applyExecutionOutcomes([], [{ ...plugin, status: 'done' }, { ...apiKey, status: 'done' }], true, new Set([plugin.itemId, apiKey.itemId]))

    expect(rows).toEqual([])
  })

  it('部分修改说明出现在汇总中，不输出诊断里的敏感配置', () => {
    const item = organizeItem('skill', 'codexCli', '.codex/skills/example')
    const html = renderToStaticMarkup(<OrganizeIssuesModal blocked outcomes={[]} onClose={() => undefined} issues={[{ ...item, phase: 'execute', operation: 'removeSource', effect: 'partial', error: { code: 'filePermissionDenied', params: {}, diagnostic: 'secret-token' } }]} />)
    expect(html).toContain('.codex/skills/example')
    expect(html).toContain('Some files may already have changed')
    expect(html).not.toContain('secret-token')
  })
})
