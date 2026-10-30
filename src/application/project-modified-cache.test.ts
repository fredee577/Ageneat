import { expect, it, vi } from 'vitest'
import { createProjectModifiedCache, type ProjectModifiedSnapshot } from './project-modified-cache'
import type { GatewayResult } from './ports/native-gateway'

it('刷新期间旧请求完成不会覆盖新轮结果', async () => {
  const cache = createProjectModifiedCache()
  let finish!: (result: GatewayResult<ProjectModifiedSnapshot>) => void
  const old = cache.read('/p', 'claude', () => new Promise(resolve => { finish = resolve }))
  await Promise.resolve()
  cache.invalidate()
  const current = { ok: true as const, value: { resources: [], modifiedResources: [] } }
  await cache.read('/p', 'claude', async () => current)
  finish({ ok: false, error: { code: 'operationFailed', params: {} } })
  await old
  const read = vi.fn(async () => current)
  expect(await cache.read('/p', 'claude', read)).toBe(current)
  expect(read).not.toHaveBeenCalled()
})
