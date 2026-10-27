import { describe, expect, it, vi } from 'vitest'
import { SkillImportTask, type SkillImportCandidate, type SkillImportPort } from './skill-import'
const candidate = (id: string, name = id, checksum = id): SkillImportCandidate => ({ id, name, checksum, source: `/input/${id}`, description: '', status: 'ready' })
function setup(items: SkillImportCandidate[]) {
  const port: SkillImportPort = { begin: vi.fn(async () => 'session'), prepare: vi.fn(async () => items), commit: vi.fn(async () => 'imported' as const), clear: vi.fn(async () => {}), cancel: vi.fn(async () => {}) }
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
    await task.add([]); expect(task.snapshot().local).toBe(false)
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
    expect(port.clear).toHaveBeenCalledWith('session'); expect(task.snapshot()).toMatchObject({ rows: [], local: false, busy: false, cancelling: false })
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
    expect(await task.clear()).toBe(true); expect(task.snapshot().local).toBe(false)
  })
})
