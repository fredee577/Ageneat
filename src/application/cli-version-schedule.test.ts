import { expect, it, vi } from 'vitest'
import { createScheduledVersionChecker, type VersionCacheEntry } from './cli-version-schedule'
import { defaultPreferences, type Preferences } from '../contracts/preferences'
it('按每天或每周缓存，关闭自动检查仍可手动刷新，并合并并发请求', async () => {
  let now = 1000000000
  let preferences: Preferences = { ...defaultPreferences }
  const entries = new Map<string, VersionCacheEntry>()
  const check = vi.fn(async () => ({ status: 'available' as const, version: '1.0.0' }))
  const run = createScheduledVersionChecker(check, async () => ({ ok: true, value: preferences }), { read: id => entries.get(id) ?? null, write: (id, entry) => { entries.set(id, entry) } }, () => now)
  await Promise.all([run('claude'), run('claude')])
  expect(check).toHaveBeenCalledTimes(1)
  await run('claude'); expect(check).toHaveBeenCalledTimes(1)
  now += 86400000
  await run('claude'); expect(check).toHaveBeenCalledTimes(2)
  preferences = { ...preferences, cliVersionFrequency: 'weekly' }
  now += 86400000
  await run('claude'); expect(check).toHaveBeenCalledTimes(2)
  now += 6 * 86400000
  await run('claude'); expect(check).toHaveBeenCalledTimes(3)
  preferences = { ...preferences, cliVersionFrequency: 'never' }
  expect(await run('codex')).toEqual({ status: 'notChecked' })
  await run('claude'); expect(check).toHaveBeenCalledTimes(3)
  await run('codex', true); expect(check).toHaveBeenCalledTimes(4)
})
it('读取设置失败不自动发起网络检查', async () => {
  const check = vi.fn()
  const run = createScheduledVersionChecker(check, async () => ({ ok: false, error: { code: 'operationFailed', params: {} } }), { read: () => null, write: vi.fn() })
  expect(await run('claude')).toEqual({ status: 'failed' })
  expect(check).not.toHaveBeenCalled()
})
