import type { LatestVersionCheck } from '../contracts/agent-version'
import type { Preferences } from '../contracts/preferences'
import type { ExecutableAgentId } from '../domain/agent'
import type { GatewayResult } from './ports/native-gateway'
export interface VersionCacheEntry { checkedAt: number; result: LatestVersionCheck }
export interface VersionCache { read: (id: string) => VersionCacheEntry | null; write: (id: string, entry: VersionCacheEntry) => void }
export function createScheduledVersionChecker(check: (id: ExecutableAgentId) => Promise<LatestVersionCheck>, load: () => Promise<GatewayResult<Preferences>>, cache: VersionCache, now = Date.now) {
  const pending = new Map<string, Promise<LatestVersionCheck>>()
  return (id: ExecutableAgentId, force = false): Promise<LatestVersionCheck> => {
    const existing = pending.get(id)
    if (existing) return existing
    const run = async (): Promise<LatestVersionCheck> => {
      const cached = cache.read(id)
      if (!force) {
        const preferences = await load()
        if (!preferences.ok) return cached?.result ?? { status: 'failed' }
        const frequency = preferences.value.cliVersionFrequency
        if (frequency === 'never') return cached?.result ?? { status: 'notChecked' }
        const age = cached ? now() - cached.checkedAt : Infinity
        if (cached && age >= 0 && age < (frequency === 'weekly' ? 7 : 1) * 86400000) return cached.result
      }
      const result = await check(id)
      // 失败也计入检查周期，手动刷新仍可立即重试。 / Count failed attempts toward the interval; manual refresh can retry immediately.
      cache.write(id, { checkedAt: now(), result })
      return result
    }
    const request = run().finally(() => pending.delete(id))
    pending.set(id, request)
    return request
  }
}
