import { skillCopyNameError } from './skill-copy'

export type ImportStatus = 'ready' | 'nameConflict' | 'alreadyInLibrary' | 'invalid' | 'importing' | 'imported' | 'failed' | 'duplicate'
export interface SkillImportCandidate { id: string; name: string; description: string; source: string; checksum: string; status: ImportStatus; reason?: string | null; replacementChecksum?: string | null }
export interface SkillImportRow extends SkillImportCandidate { selected: boolean; tags: string[]; replace?: boolean; conflictSource?: 'batch' | 'library' }
export interface ConnectionResult { endpoint: 'githubApi' | 'githubFiles' | 'npm'; connected: boolean; milliseconds: number; runtimeAvailable?: boolean | null }
export interface SkillImportPort {
  begin(): Promise<string>
  prepare(session: string, paths: string[]): Promise<SkillImportCandidate[]>
  commit(request: { session: string; candidate: string; checksum: string; name: string; tags: string[]; replacementChecksum?: string | null }): Promise<ImportStatus>
  clear(session: string): Promise<void>
  cancel(session: string): Promise<void>
}
export interface SkillImportServices extends SkillImportPort {
  availableTags(): Promise<string[]>
  choose(kind: 'folder' | 'zip'): Promise<string[]>
  listenDrop(handler: (event: { type: 'enter' | 'over' | 'leave' | 'drop'; x?: number; y?: number; paths?: string[] }) => void): Promise<() => void>
  check(endpoint: ConnectionResult['endpoint'], signal: AbortSignal, refresh?: boolean): Promise<ConnectionResult>
}
export interface ImportState { rows: SkillImportRow[]; busy: boolean; cancelling: boolean; local: boolean; error: string | null }
export function importError(error: unknown): string { const e = error as { params?: { reason?: string }; message?: string }; return e?.params?.reason ?? e?.message ?? 'operationFailed' }
export function selectable(row: SkillImportRow): boolean { return ['ready', 'failed'].includes(row.status) }

// 获取与入库生命周期独立于 React；取消等待当前原子操作完成再清理。 / React-independent lifecycle; cancellation waits for the current atomic operation before cleanup.
export class SkillImportTask {
  private state: ImportState = { rows: [], busy: false, cancelling: false, local: false, error: null }
  private listeners = new Set<() => void>()
  private session: string | null = null
  private cancelled = false
  private running: Promise<void> = Promise.resolve()
  constructor(private port: SkillImportPort) {}
  snapshot = () => this.state
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  private set(update: Partial<ImportState>) { this.state = { ...this.state, ...update }; this.listeners.forEach(fn => fn()) }
  private patch(id: string, update: Partial<SkillImportRow>) { this.set({ rows: this.state.rows.map(row => row.id === id ? { ...row, ...update } : row) }) }
  add(paths: string[]): Promise<void> {
    if (!paths.length || this.state.busy) return Promise.resolve()
    this.cancelled = false; this.set({ busy: true, local: true, error: null })
    this.running = (async () => {
      try {
        this.session ??= await this.port.begin()
        if (this.cancelled) return
        const candidates = await this.port.prepare(this.session, [...new Set(paths)])
        if (this.cancelled) return
        const rows = [...this.state.rows]
        for (const candidate of candidates) {
          if (rows.some(row => row.source === candidate.source && row.checksum === candidate.checksum)) continue
          const duplicate = candidate.checksum && rows.some(row => row.checksum === candidate.checksum)
          const conflict = rows.some(row => row.name === candidate.name && !['invalid', 'duplicate', 'alreadyInLibrary'].includes(row.status))
          const status = duplicate ? 'duplicate' : candidate.status === 'ready' && conflict ? 'nameConflict' : candidate.status
          rows.push({ ...candidate, status, conflictSource: status === 'nameConflict' ? (candidate.status === 'ready' ? 'batch' : 'library') : undefined, selected: status === 'ready', tags: [] })
        }
        this.set({ rows })
      } catch (error) { if (!this.cancelled) this.set({ error: importError(error) }) }
      finally { this.set({ busy: false }) }
    })()
    return this.running
  }
  select(id: string, selected: boolean) { if (!this.state.busy) this.set({ rows: this.state.rows.map(row => (id === '*' || row.id === id) && selectable(row) ? { ...row, selected } : row) }) }
  tags(id: string, tags: string[]) { if (!this.state.busy) this.patch(id, { tags: [...new Set(tags.map(t => t.trim()).filter(Boolean))] }) }
  replace(id: string) {
    if (this.state.busy) return
    const row = this.state.rows.find(row => row.id === id)
    if (row?.status !== 'nameConflict' || !row.replacementChecksum) return
    if (this.state.rows.some(other => other.id !== id && other.name === row.name && selectable(other))) return
    this.patch(id, { replace: true, status: 'ready', selected: true, reason: null })
  }
  rename(id: string, name: string): string | undefined {
    if (this.state.busy) return 'busy'
    const error = skillCopyNameError(name, [])
    if (error) return error
    if (this.state.rows.some(row => row.id !== id && row.name === name && !['invalid', 'duplicate'].includes(row.status))) return 'resourceConflict'
    this.patch(id, { name, replace: false, status: 'ready', selected: true, reason: null }); return undefined
  }
  importSelected(): Promise<void> {
    if (this.state.busy || !this.session) return Promise.resolve()
    const selected = this.state.rows.filter(row => row.selected && selectable(row)); if (!selected.length) return Promise.resolve()
    this.cancelled = false; this.set({ busy: true, error: null })
    this.running = (async () => {
      try {
        for (const row of selected) {
          if (this.cancelled) break
          this.patch(row.id, { status: 'importing', reason: null })
          try {
            const status = await this.port.commit({ session: this.session!, candidate: row.id, checksum: row.checksum, name: row.name, tags: row.tags, ...(row.replace ? { replacementChecksum: row.replacementChecksum } : {}) })
            this.patch(row.id, { status, conflictSource: status === 'nameConflict' ? 'library' : undefined, selected: status === 'failed' })
          } catch (error) { this.patch(row.id, { status: 'failed', reason: importError(error) }) }
        }
      } finally { this.set({ busy: false }) }
    })()
    return this.running
  }
  async clear(): Promise<boolean> {
    this.cancelled = true; this.set({ cancelling: true })
    if (this.session) { try { await this.port.cancel(this.session) } catch { /* 当前操作可能已结束，仍需清理。 / Cleanup remains necessary after an operation ends. */ } }
    await this.running
    try {
      if (this.session) await this.port.clear(this.session)
      this.session = null
      this.set({ rows: [], busy: false, cancelling: false, local: false, error: null }); return true
    } catch (error) { this.set({ cancelling: false, error: importError(error) }); return false }
  }
}
