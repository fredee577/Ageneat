import { expect, it, vi } from 'vitest'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createLaunchCommandChecker } from './check-agent-launch'

it('同版本复用探测，版本变化和手动刷新重新检测', async () => {
  const registry = createAdapterRegistry()
  const launch = { command: 'codex', commandPath: '/bin/codex', status: 'available' as const, checkedAt: 'now' }
  const discoverAgents = vi.fn().mockResolvedValue({ ok: true, value: { agents: [{ agentId: 'codex', editions: { cli: { launch } } }] } })
  const check = createLaunchCommandChecker(registry, { discoverAgents })
  expect(await check('codex', '1.0')).toEqual(launch)
  expect(discoverAgents).toHaveBeenCalledWith({ agents: [registry.get('codex')!.discovery] })
  await check('codex', '1.0')
  expect(discoverAgents).toHaveBeenCalledTimes(1)
  await check('codex', '1.1')
  expect(discoverAgents).toHaveBeenCalledTimes(2)
  await check('codex', '1.1', true)
  expect(discoverAgents).toHaveBeenCalledTimes(3)
  discoverAgents.mockRejectedValueOnce(Error('failed'))
  expect(await check('codex', '1.1', true)).toMatchObject({ command: 'codex', status: 'executionFailed' })
})


it('并发请求共享探测，切换 Agent 不清除已有版本结果', async () => {
  const registry = createAdapterRegistry()
  const discoverAgents = vi.fn().mockResolvedValue({ ok: true, value: { agents: [] } })
  const check = createLaunchCommandChecker(registry, { discoverAgents })
  const first = check('codex', null)
  expect(check('codex', null)).toBe(first)
  await first
  await check('claude', '1.0')
  await check('codex', null)
  expect(discoverAgents).toHaveBeenCalledTimes(2)
})
