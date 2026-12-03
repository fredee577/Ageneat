import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComponentProps } from 'react'
import '../../i18n'
import * as workflows from '../../../application/organize-workflow'
import { BackupStep } from './backup-step'
import { organizeItem } from '../../../contracts/organize-report'

// 服务端渲染读取真实工作流快照，避免挂载时触发副作用。 / Read real workflow snapshots during server rendering without mount effects.
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))

afterEach(() => vi.restoreAllMocks())

function render(workflow: ReturnType<typeof workflows.createOrganizeWorkflow>, protectedResources: ComponentProps<typeof BackupStep>['protectedResources'] = []) {
  vi.spyOn(workflows, 'createOrganizeWorkflow').mockReturnValue(workflow)
  return renderToStaticMarkup(<BackupStep
    agentIds={['claude']} onHeaderStatusChange={() => undefined}
    protectedResources={protectedResources}
    onCreateBackup={async () => { throw new Error('unexpected backup') }}
    onRevealBackup={async () => ({ ok: true, value: undefined })}
    onRevealConflictPath={async () => ({ ok: true, value: undefined })}
    onBackToScan={async () => ({ ok: true, value: undefined })}
    onContinueToNewInstruction={() => undefined}
  />)
}

describe('预检与备份展示', () => {
  it('普通 Instruction 可勾选，软链接不可勾选，执行后锁定', async () => {
    const candidate = { agentId: 'codex' as const, originalPath: '.codex/AGENTS.md', checksum: 'hash', resourceId: 'instruction/main', sourceType: 'main' as const, moduleFileName: 'main.md' }
    const workflow = workflows.createOrganizeWorkflow({
      onPrepareInstructions: async () => ({ ok: true, value: { candidates: [candidate, { ...candidate, originalPath: '.codex/AGENTS.override.md', isSymlink: true }] } }),
      onCreateBackup: async () => ({ ok: true, value: { backupId: 'fixture', backupPath: '', agentIds: [], agentBackups: [], entries: [] } }),
    })
    await workflow.prepareOrganize()
    let html = render(workflow)
    expect(html.match(/type="checkbox"/g)).toHaveLength(1)
    expect(html).toContain('SKIP AGENTS.md')
    workflow.changeUserSkip(organizeItem('instruction', candidate.agentId, candidate.originalPath).itemId, true)
    html = render(workflow)
    expect(html).toContain('checked=""')
    expect(html).toContain('>user skip</span>')
    await workflow.startOrganize()
    expect(render(workflow)).toMatch(/type="checkbox"[^>]*disabled=""/)
  })
  it('预检转圈时备份等待且没有明细', () => {
    const workflow = workflows.createOrganizeWorkflow({ onCreateBackup: vi.fn() })
    const html = render(workflow)
    expect(html).toContain('PRECHECK')
    const backup = html.slice(html.indexOf('backup-step is-pending'))
    expect(backup).toContain('Waiting')
    expect(backup).not.toContain('backup-spinner')
    expect(html).not.toContain('execution-result-table is-backup')
    expect(html).not.toContain('start organize')
  })

  it('无操作时备份为横线、不可展开，直接显示下一步', async () => {
    const workflow = workflows.createOrganizeWorkflow({ onCreateBackup: vi.fn() })
    await workflow.prepareOrganize()
    const html = render(workflow)
    expect(html).toContain('backup-step is-skipped')
    expect(html).toContain('organize-stage-empty')
    expect(html).not.toContain('aria-expanded')
    expect(html).not.toContain('execution-result-table is-backup')
    expect(html).not.toContain('Skipped')
    expect(html).not.toContain('start organize')
    expect(html).toContain('new instruction')
    expect(html).toContain('organize-action-footer')
  })

  it('预检完成后展示说明弹窗及返回扫描结果的按钮', async () => {
    const workflow = workflows.createOrganizeWorkflow({
      onPrepareInstructions: async () => ({ ok: true, value: { candidates: [{ agentId: 'codex' as const, originalPath: '.codex/AGENTS.md', checksum: 'hash', resourceId: 'instruction/main', sourceType: 'main' as const, moduleFileName: 'main.md' }] } }),
      onCreateBackup: async () => ({ ok: true, value: { backupId: 'fixture', backupPath: '', agentIds: [], agentBackups: [], entries: [] } }),
    })
    await workflow.prepareOrganize()

    const html = render(workflow)
    expect(html).toContain('What organization will do')
    expect(html).toContain('[ Preset ]')
    expect(html).toContain('Previous setup')
    expect(html).toContain('aria-modal="true"')
    expect(workflow.getSnapshot().result).toBeNull()
    expect(html).toContain('>back</button>')
    expect(html).toContain('start organize')
    expect(html).not.toContain('Nothing to organize')
  })

  it('无整理项时提示确认，收尾完成后才显示下一步，重复确认只执行一次', async () => {
    let finish!: () => void
    const pending = new Promise<void>((resolve) => { finish = resolve })
    const onCreateBackup = vi.fn()
    const onLibraryOnly = vi.fn(async () => {})
    const onOrganizationComplete = vi.fn(async () => { await pending; return { ok: true as const, value: undefined } })
    const workflow = workflows.createOrganizeWorkflow({ onCreateBackup, onLibraryOnly, onOrganizationComplete })
    await workflow.prepareOrganize()
    let html = render(workflow)
    expect(html).toContain('Neat ✨')
    expect(html).toContain('Nothing to organize')
    expect(html).toContain('>OK</button>')
    expect(html).not.toContain('start organize')
    expect(html).not.toContain('new instruction')
    expect(onOrganizationComplete).not.toHaveBeenCalled()
    const completion = workflow.startOrganize()
    await workflow.startOrganize()
    html = render(workflow)
    expect(html).not.toContain('Nothing to organize')
    expect(html).not.toContain('new instruction')
    finish()
    await completion
    expect(render(workflow)).toContain('new instruction')
    expect(onCreateBackup).not.toHaveBeenCalled()
    expect(onLibraryOnly).toHaveBeenCalledTimes(1)
    expect(onOrganizationComplete).toHaveBeenCalledTimes(1)
  })

  it('预检存在问题时不提示无需整理', async () => {
    const issue = { phase: 'preflight' as const, operation: 'prepare', effect: 'unchanged' as const, error: { code: 'operationFailed' as const, params: {} } }
    const workflow = workflows.createOrganizeWorkflow({
      onCreateBackup: vi.fn(),
      onLibraryOnly: async () => {},
      onPrepareInstructions: async () => ({ ok: true, value: { candidates: [], issues: [issue] } }),
    })
    await workflow.prepareOrganize()
    expect(render(workflow)).not.toContain('Nothing to organize')
    expect(render(workflow)).toContain('start organize')
  })

  it('空批次收尾失败仍展示错误，不出现下一步', async () => {
    const failed = workflows.createOrganizeWorkflow({
      onCreateBackup: vi.fn(), onLibraryOnly: async () => {},
      onOrganizationComplete: async () => ({ ok: false, error: { code: 'operationFailed', params: {} } }),
    })
    await failed.prepareOrganize()
    await failed.startOrganize()
    expect(render(failed)).not.toContain('Nothing to organize')
    expect(render(failed)).not.toContain('new instruction')
    expect(failed.getSnapshot()).toMatchObject({ completed: false, issuesVisible: true })
  })

  it('阻断预检显示失败和错误数字，不显示备份转圈', async () => {
    const workflow = workflows.createOrganizeWorkflow({
      onCreateBackup: vi.fn(),
      onPrepareInstructions: async () => ({ ok: false, error: { code: 'operationFailed', params: { blocked: true } } }),
    })
    await workflow.prepareOrganize()
    const html = render(workflow)
    expect(html).toContain('organize-stage-failed')
    expect(html).toContain('failure-count')
    expect(html).not.toContain('backup-spinner')
  })

  it('策略保护的资源仅展示为 Read only，不进入工作流候选', () => {
    const workflow = workflows.createOrganizeWorkflow({ onCreateBackup: vi.fn() })
    const html = render(workflow, [{
      agentId: 'codex',
      resource: {
        kind: 'mcp', id: 'mcp:computer-use', name: 'computer-use', description: null,
        sourcePath: '/Users/test/.codex/config.toml', resolvedPath: '/Users/test/.codex/config.toml', transport: 'stdio',
      },
    }])

    expect(html).toContain('computer-use')
    expect(html).toContain('Read only')
    expect(html).toContain('><span class="empty-value">-</span></span>')
  })
})
