export interface AppUpdateInfo { version: string; notes: string }
export interface AppUpdateCheck { latestVersion: string; latestNotes: string; update: AppUpdateInfo | null }
export type UpdatePhase = 'idle' | 'checking' | 'available' | 'current' | 'downloading' | 'installing' | 'restarting' | 'error'
export interface UpdateProgress { phase: 'downloading' | 'installing' | 'restarting'; downloaded: number; total?: number | null }
export interface AppUpdatePort {
  check(): Promise<AppUpdateCheck>
  install(): Promise<void>
  cancel(): Promise<boolean>
  listen(callback: (progress: UpdateProgress) => void): Promise<() => void>
  completed(): Promise<AppUpdateInfo | null>
  dismiss(): Promise<void>
}
export interface UpdateSnapshot {
  phase: UpdatePhase
  update: AppUpdateInfo | null
  latestVersion: string | null
  latestNotes: string
  completed: AppUpdateInfo | null
  downloaded: number
  total: number | null
  error: string | null
}

export class AppUpdater {
  private snapshot: UpdateSnapshot = { phase: 'idle', latestVersion: null, latestNotes: '', update: null, completed: null, downloaded: 0, total: null, error: null }
  private listeners = new Set<() => void>()
  private running = false
  constructor(private port: AppUpdatePort) {}
  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private set(next: Partial<UpdateSnapshot>) { this.snapshot = { ...this.snapshot, ...next }; this.listeners.forEach(listener => listener()) }
  dismissError() { if (!this.running) this.set({ phase: this.snapshot.update ? 'available' : 'idle', error: null }) }
  async loadCompleted() {
    try { this.set({ completed: await this.port.completed() }) } catch { /* 日志读取失败不阻塞启动。 / Receipt failures must not block startup. */ }
  }
  async dismissCompleted() {
    try { await this.port.dismiss(); this.set({ completed: null }) }
    catch { this.set({ error: 'storage' }) }
  }
  async check() {
    if (this.running) return
    this.running = true
    this.set({ phase: 'checking', error: null, update: null })
    try {
      const { update, latestVersion, latestNotes } = await this.port.check()
      this.set({ update, latestVersion, latestNotes, phase: update ? 'available' : 'current' })
    } catch (error) { this.set({ phase: 'error', error: typeof error === 'string' ? error : 'checkFailed' }) }
    finally { this.running = false }
  }
  async cancel() {
    if (this.snapshot.phase !== 'downloading') return
    try { await this.port.cancel() } catch { /* 等待实际下载结束再解锁。 / Unlock only after the download settles. */ }
  }
  async install() {
    if (this.running || !this.snapshot.update) return
    this.running = true
    this.set({ phase: 'downloading', downloaded: 0, total: null, error: null })
    let stop: (() => void) | undefined
    try {
      stop = await this.port.listen(progress => this.set({ ...progress, total: progress.total && progress.total > 0 ? progress.total : null }))
      await this.port.install()
      this.set({ phase: 'restarting' })
    } catch (error) { this.set(error === 'cancelled' ? { phase: 'available', error: null, downloaded: 0, total: null } : { phase: 'error', error: typeof error === 'string' ? error : 'downloadFailed' }) }
    finally { stop?.(); this.running = false }
  }
}
