import { describe, expect, it, vi } from 'vitest'
import { SkillImportTask, needsSkillImportCloseConfirmation, type SkillImportCandidate, type SkillImportPort } from './skill-import'
const candidate = (id: string, name = id, checksum = id): SkillImportCandidate => ({ id, name, checksum, source: `/input/${id}`, description: '', status: 'ready' })
function setup(items: SkillImportCandidate[]) {
  const port: SkillImportPort = { begin: vi.fn(async () => 'session'), discard: vi.fn(async () => {}), prepare: vi.fn(async () => items), commit: vi.fn(async () => 'imported' as const), clear: vi.fn(async () => {}), cancel: vi.fn(async () => {}) }
  return { port, task: new SkillImportTask(port) }
}
describe('local skill import', () => {
  it('replaces only explicitly chosen Library conflicts with the scanned checksum', async () => {
    const { task, port } = setup([{ ...candidate('one'), status: 'nameConflict', replacementChecksum: 'old-hash' }])
    await task.add(['/input']); await task.importSelected(); expect(port.commit).not.toHaveBeenCalled()
    task.replace('one'); await task.importSelected()
    expect(port.commit).toHaveBeenCalledWith(expect.objectContaining({ replacementChecksum: 'old-hash' }))
    expect(task.snapshot().rows[0].status).toBe('imported')
  })
  it('does not lock on cancelled selection; deduplicates batch paths and content', async () => {
    const { port, task } = setup([candidate('one'), candidate('two', 'two', 'one')])
    await task.add([]); expect(task.snapshot().mode).toBeUndefined()
    await task.add(['/input', '/input']); expect(port.prepare).toHaveBeenCalledWith('session', ['/input'])
    expect(task.snapshot().rows.map(row => row.status)).toEqual(['ready', 'duplicate'])
    await task.add(['/input']); expect(task.snapshot().rows).toHaveLength(2)
  })
  it('flags same-name candidates and supports renaming with tags', async () => {
    const { port, task } = setup([candidate('one', 'demo'), candidate('two', 'demo')])
    await task.add(['/input']); expect(task.snapshot().rows[1].status).toBe('nameConflict'); expect(task.snapshot().rows[1].conflictSource).toBe('batch')
    expect(task.rename('two', '../bad')).toBeTruthy(); expect(task.rename('two', 'demo')).toBeTruthy()
    expect(task.rename('two', 'demo-two')).toBeUndefined(); task.tags('two', [' tag ', 'tag'])
    await task.importSelected(); expect(port.commit).toHaveBeenCalledWith(expect.objectContaining({ candidate: 'two', name: 'demo-two', tags: ['tag'] }))
  })
  it('keeps successes and retries only selected failures', async () => {
    const { port, task } = setup([candidate('one'), candidate('two')])
    vi.mocked(port.commit).mockRejectedValueOnce({ params: { reason: 'writeFailed' } }).mockResolvedValue('imported')
    await task.add(['/input']); await task.importSelected()
    expect(task.snapshot().rows.map(row => row.status)).toEqual(['failed', 'imported'])
    await task.importSelected(); expect(port.commit).toHaveBeenCalledTimes(3)
    expect(task.snapshot().rows.every(row => row.status === 'imported')).toBe(true)
  })
  it('revalidates late conflicts without reporting success', async () => {
    const { port, task } = setup([candidate('one')]); vi.mocked(port.commit).mockResolvedValue('nameConflict')
    await task.add(['/input']); await task.importSelected(); expect(task.snapshot().rows[0].status).toBe('nameConflict'); expect(task.snapshot().rows[0].conflictSource).toBe('library')
  })
  it('cancels preparation and cleans only after in-flight work completes', async () => {
    const { port, task } = setup([]); let resolve!: (items: SkillImportCandidate[]) => void
    vi.mocked(port.prepare).mockImplementation(() => new Promise(done => { resolve = done }))
    const adding = task.add(['/input']); await Promise.resolve()
    const clearing = task.clear(); expect(port.cancel).toHaveBeenCalledWith('session'); expect(port.clear).not.toHaveBeenCalled()
    resolve([candidate('one')]); await adding; await clearing
    expect(port.clear).toHaveBeenCalledWith('session'); expect(task.snapshot()).toMatchObject({ rows: [], mode: undefined, busy: false, cancelling: false })
  })
  it('stops the remaining batch after cancel while preserving committed work', async () => {
    const { port, task } = setup([candidate('one'), candidate('two')]); let resolve!: (status: 'imported') => void
    vi.mocked(port.commit).mockImplementation(() => new Promise(done => { resolve = done }))
    await task.add(['/input']); const importing = task.importSelected(); const clearing = task.clear()
    resolve('imported'); await importing; await clearing; expect(port.commit).toHaveBeenCalledTimes(1)
  })
  it('retains the session when cleanup fails so the user can retry', async () => {
    const { port, task } = setup([candidate('one')]); await task.add(['/input'])
    vi.mocked(port.clear).mockRejectedValueOnce({ params: { reason: 'writeFailed' } })
    expect(await task.clear()).toBe(false); expect(task.snapshot().error).toBe('writeFailed')
    expect(await task.clear()).toBe(true); expect(task.snapshot().mode).toBeUndefined()
  })
})

describe('GitHub repository import', () => {
  it('shows repository progress before exposing prepared rows and never auto-imports', async () => {
    const { task, port } = setup([])
    port.prepareGithub = vi.fn(async (_session, _url, progress) => {
      progress({ downloadedBytes: 512, totalBytes: null, phase: 'cloning' })
      expect(task.snapshot()).toMatchObject({ rows: [], busy: true, progress: { downloadedBytes: 512, totalBytes: null } })
      return [candidate('one', 'one'), candidate('two', 'two', 'other')]
    })
    await task.addGithub('https://github.com/o/r')
    expect(task.snapshot().rows.map(r => r.selected)).toEqual([false, false])
    expect(task.snapshot().progress).toBeNull(); expect(port.commit).not.toHaveBeenCalled()
    task.select('two', true); await task.importSelected()
    expect(port.commit).toHaveBeenCalledTimes(1)
    expect(port.commit).toHaveBeenCalledWith(expect.objectContaining({ candidate: 'two' }))
    await task.add(['/local']); expect(port.prepare).not.toHaveBeenCalled()
  })
  it('selects a sole ready skill after scanning', async () => {
    const { task, port } = setup([])
    port.prepareGithub = vi.fn(async () => [candidate('one')])
    await task.addGithub('url'); expect(task.snapshot().rows[0].selected).toBe(true)
    expect(port.commit).not.toHaveBeenCalled()
  })
  it('allows retry after repository failure without stale progress', async () => {
    const { task, port } = setup([])
    port.prepareGithub = vi.fn().mockRejectedValueOnce(new Error('githubRateLimit')).mockResolvedValueOnce([candidate('one')])
    await task.addGithub('url'); expect(task.snapshot()).toMatchObject({ error: 'githubRateLimit', progress: null, rows: [], busy: false })
    await task.addGithub('url'); expect(task.snapshot().rows).toHaveLength(1)
  })
  it('awaits repository cancellation before removing the session', async () => {
    const { task, port } = setup([]); let finish!: (value: SkillImportCandidate[]) => void
    port.prepareGithub = vi.fn(() => new Promise<SkillImportCandidate[]>(resolve => { finish = resolve }))
    const adding = task.addGithub('url'); await vi.waitFor(() => expect(port.prepareGithub).toHaveBeenCalled())
    const clearing = task.clear(); expect(port.clear).not.toHaveBeenCalled()
    finish([candidate('one')]); await adding; await clearing
    expect(task.snapshot()).toMatchObject({ rows: [], mode: undefined, progress: null })
  })
})

describe('npx import', () => {
  it('uses the same selection pipeline and locks other modes', async () => {
    const { task, port } = setup([])
    port.prepareNpx = vi.fn(async (_session, _input, progress) => { progress({ downloadedBytes: 0, totalBytes: null, phase: 'installing' }); return [candidate('npx')] })
    port.prepareGithub = vi.fn()
    await task.addNpx('npx skills add o/r')
    expect(task.snapshot().rows[0]).toMatchObject({ origin: 'npx', selected: true })
    await task.addGithub('url'); await task.add(['/local'])
    expect(port.prepareGithub).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled()
    expect(port.commit).not.toHaveBeenCalled(); await task.importSelected(); expect(port.commit).toHaveBeenCalledTimes(1)
  })
})

describe('candidate recovery and staging cleanup', () => {
  it('refreshes failed snapshots while retaining tags and importing healthy peers', async () => {
    const { task, port } = setup([candidate('old', 'demo')])
    await task.add(['/input']); task.tags('old', ['coding'])
    vi.mocked(port.commit).mockRejectedValueOnce({ params: { reason: 'sourceChanged' } })
    await task.importSelected()
    vi.mocked(port.prepare).mockResolvedValue([{ ...candidate('fresh', 'demo'), source: '/input/old' }, candidate('peer')])
    await task.add(['/input'])
    expect(task.snapshot().rows.map(row => row.id)).toEqual(['fresh', 'peer'])
    expect(task.snapshot().rows[0]).toMatchObject({ status: 'ready', selected: true, tags: ['coding'] })
    expect(port.discard).toHaveBeenCalledWith('session', ['old'])
    await task.importSelected()
    expect(task.snapshot().rows.every(row => row.status === 'imported')).toBe(true)
  })
  it('releases re-added and duplicate snapshots without deleting the active candidate', async () => {
    const { task, port } = setup([candidate('first')])
    await task.add(['/input'])
    vi.mocked(port.prepare).mockResolvedValue([
      { ...candidate('repeat'), source: '/input/first', checksum: 'first' },
      candidate('duplicate', 'other', 'first'),
      { ...candidate('known'), status: 'alreadyInLibrary' },
    ])
    await task.add(['/input'])
    expect(port.discard).toHaveBeenCalledWith('session', ['repeat', 'duplicate', 'known'])
    expect(task.snapshot().rows[0]).toMatchObject({ id: 'first', status: 'ready' })
  })
  it('keeps separate npx errors and allows successful retries of each skill', async () => {
    const { task, port } = setup([])
    port.prepareNpx = vi.fn(async () => ['one', 'two'].map(id => ({ ...candidate(id), source: 'https://github.com/o/r', checksum: '', status: 'invalid' as const })))
    await task.addNpx('url')
    expect(task.snapshot().rows).toHaveLength(2)
    vi.mocked(port.prepareNpx).mockResolvedValue([{ ...candidate('fresh', 'one'), source: 'https://github.com/o/r' }])
    await task.addNpx('url')
    expect(task.snapshot().rows.map(row => [row.name, row.status])).toEqual([['two', 'invalid'], ['one', 'ready']])
  })
})

it('关闭导入：空任务和全部导入不确认，待处理、失败或运行中需确认', async () => {
  const { task } = setup([candidate('one')])
  expect(needsSkillImportCloseConfirmation(task.snapshot())).toBe(false)
  await task.add(['/input/one'])
  expect(needsSkillImportCloseConfirmation(task.snapshot())).toBe(true)
  await task.importSelected()
  expect(needsSkillImportCloseConfirmation(task.snapshot())).toBe(false)
  expect(needsSkillImportCloseConfirmation({ ...task.snapshot(), busy: true })).toBe(true)
  expect(needsSkillImportCloseConfirmation({ ...task.snapshot(), rows: [] })).toBe(true)
  expect(needsSkillImportCloseConfirmation({ ...task.snapshot(), rows: task.snapshot().rows.map(row => ({ ...row, status: 'failed' })) })).toBe(true)
})

it('清除操作提示保留候选，并允许后续错误再次显示', async () => {
  const { port, task } = setup([candidate('one')])
  await task.add(['/input'])
  vi.mocked(port.prepare).mockRejectedValue({ params: { reason: 'readFailed' } })
  await task.add(['/other'])
  const before = task.snapshot()
  expect(before.error).toBe('readFailed')
  task.dismissError()
  expect(task.snapshot()).toEqual({ ...before, error: null })
  await task.add(['/other'])
  expect(task.snapshot().error).toBe('readFailed')
})
