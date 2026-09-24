import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import * as workflows from '../../../application/organize-workflow'
import { BackupStep } from './backup-step'

// 服务端渲染读取真实工作流快照，避免挂载时触发副作用。 / Read real workflow snapshots during server rendering without mount effects.
vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))

afterEach(() => vi.restoreAllMocks())

function render(workflow: ReturnType<typeof workflows.createOrganizeWorkflow>) {
  vi.spyOn(workflows, 'createOrganizeWorkflow').mockReturnValue(workflow)
  return renderToStaticMarkup(<BackupStep
    agentIds={['claudeCli']} apiKeyValues={{}} onHeaderStatusChange={() => undefined}
    onCreateBackup={async () => { throw new Error('unexpected backup') }}
    onRevealBackup={async () => ({ ok: true, value: undefined })}
    onRevealConflictPath={async () => ({ ok: true, value: undefined })}
    onContinueToNewInstruction={() => undefined}
  />)
}

describe('预检与备份展示', () => {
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
    await workflow.start()
    const html = render(workflow)
    expect(html).toContain('backup-step is-skipped')
    expect(html).toContain('organize-stage-empty')
    expect(html).not.toContain('aria-expanded')
    expect(html).not.toContain('execution-result-table is-backup')
    expect(html).not.toContain('Skipped')
    expect(html).not.toContain('start organize')
    expect(html).toContain('new instruction')
  })

  it('阻断预检显示失败和错误数字，不显示备份转圈', async () => {
    const workflow = workflows.createOrganizeWorkflow({
      onCreateBackup: vi.fn(),
      onPrepareInstructions: async () => ({ ok: false, error: { code: 'operationFailed', params: {} } }),
    })
    await workflow.start()
    const html = render(workflow)
    expect(html).toContain('organize-stage-failed')
    expect(html).toContain('failure-count')
    expect(html).not.toContain('backup-spinner')
  })
})
