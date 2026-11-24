import { describe, expect, it, vi } from 'vitest'
import { AppUpdater, type AppUpdatePort, type AppUpdateCheck, type UpdateProgress } from './app-updater'
function setup() {
  let progress: (value: UpdateProgress) => void = () => {}
  const stop = vi.fn()
  const port: AppUpdatePort = {
    check: vi.fn(async () => ({ latestVersion: '0.2.0', latestNotes: 'notes', update: { version: '0.2.0', notes: 'notes' } })),
    install: vi.fn(async () => { progress({ phase: 'installing', downloaded: 100, total: 100 }) }),
    listen: vi.fn(async callback => { progress = callback; return stop }),
    cancel: vi.fn(async () => true),
    completed: vi.fn(async () => ({ version: '0.2.0', notes: 'notes' })),
    dismiss: vi.fn(async () => {}),
  }
  return { port, stop, updater: new AppUpdater(port), emit: (value: UpdateProgress) => progress(value) }
}
describe('application updater', () => {
  it('checks, subscribes before downloading, installs and restarts', async () => {
    const { updater, port, stop } = setup()
    await updater.check()
    expect(updater.getSnapshot().phase).toBe('available')
    await updater.install()
    expect(port.listen).toHaveBeenCalledOnce()
    expect(updater.getSnapshot().phase).toBe('restarting')
    expect(stop).toHaveBeenCalledOnce()
  })
  it('does not duplicate an active operation', async () => {
    const { updater, port } = setup()
    let finish!: () => void
    port.check = vi.fn(() => new Promise<AppUpdateCheck>(resolve => { finish = () => resolve({ latestVersion: '0.1.0', latestNotes: 'notes', update: null }) }))
    const first = updater.check()
    await updater.check(); await updater.install()
    expect(port.check).toHaveBeenCalledOnce(); expect(port.install).not.toHaveBeenCalled()
    finish(); await first
    expect(updater.getSnapshot().phase).toBe('current')
    expect(updater.getSnapshot().latestVersion).toBe('0.1.0')
  })
  it('keeps the actual latest version without an installable update and reports check failures', async () => {
    const { updater, port } = setup()
    port.check = vi.fn(async () => ({ latestVersion: '0.0.9', latestNotes: 'Latest release notes', update: null }))
    await updater.check()
    expect(updater.getSnapshot().latestVersion).toBe('0.0.9')
    expect(updater.getSnapshot().latestNotes).toBe('Latest release notes')
    expect(updater.getSnapshot().phase).toBe('current')
    port.check = vi.fn(async () => { throw 'authentication' })
    await updater.check()
    expect(updater.getSnapshot().phase).toBe('error')
    expect(updater.getSnapshot().error).toBe('authentication')
  })
  it('keeps failed downloads retryable and releases event subscriptions', async () => {
    const { updater, port, stop } = setup()
    port.install = vi.fn(async () => { throw 'downloadFailed' })
    await updater.check(); await updater.install()
    expect(updater.getSnapshot().phase).toBe('error')
    expect(updater.getSnapshot().update?.version).toBe('0.2.0')
    expect(stop).toHaveBeenCalledOnce()
    await updater.install()
    expect(port.install).toHaveBeenCalledTimes(2)
  })
  it('does not fabricate percentages when total is absent', async () => {
    const { updater, port, emit } = setup()
    port.install = vi.fn(async () => { emit({ phase: 'downloading', downloaded: 12, total: 0 }); expect(updater.getSnapshot().total).toBeNull() })
    await updater.check(); await updater.install()
  })
  it('shows persisted notes and acknowledges only after successful storage', async () => {
    const { updater, port } = setup()
    await updater.loadCompleted()
    expect(updater.getSnapshot().completed?.notes).toBe('notes')
    port.dismiss = vi.fn(async () => { throw 'storage' })
    await updater.dismissCompleted()
    expect(updater.getSnapshot().completed).not.toBeNull()
    port.dismiss = vi.fn(async () => {})
    await updater.dismissCompleted()
    expect(updater.getSnapshot().completed).toBeNull()
  })
  it('keeps the screen locked until cancellation settles and allows retry', async () => {
    const { updater, port } = setup()
    let rejectDownload!: (reason: string) => void
    port.install = vi.fn(() => new Promise<void>((_, reject) => { rejectDownload = reject }))
    await updater.check()
    const task = updater.install()
    await Promise.resolve()
    await updater.cancel()
    expect(port.cancel).toHaveBeenCalledOnce()
    expect(updater.getSnapshot().phase).toBe('downloading')
    rejectDownload('cancelled')
    await task
    expect(updater.getSnapshot().phase).toBe('available')
    expect(updater.getSnapshot().error).toBeNull()
  })
  it('cannot cancel once installation starts', async () => {
    const { updater, port, emit } = setup()
    port.install = vi.fn(async () => {
      emit({ phase: 'installing', downloaded: 100, total: 100 })
      await updater.cancel()
      expect(port.cancel).not.toHaveBeenCalled()
    })
    await updater.check()
    await updater.install()
  })

})
