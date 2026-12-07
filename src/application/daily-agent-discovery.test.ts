import { describe, expect, it, vi } from 'vitest'
import { activeAgentIds, createDailyAgentDiscovery } from './daily-agent-discovery'
import { createScanAdapterRegistry } from '../app/adapter-registry'
import { agentConfig } from '../app/agent-config'
import type { AgentDiscoveryResult, AgentInstallations, AgentInstallation } from '../contracts/agent-discovery'

const installed = { installed: true, version: '1.2.3', manualAdjust: false }
const missing = { ...installed, installed: false, version: null }
const codex: AgentInstallation = { agentId: 'codex', configRoot: '/home/.codex', targetRoot: '/home/.codex', editions: { cli: installed } }
const previous: AgentInstallations = { codex: { configRoot: codex.configRoot, editions: codex.editions } }
function setup(agents: AgentInstallation[], saved: AgentInstallations = {}) {
  const gateway = {
    readAgentInstallations: vi.fn(async () => ({ ok: true as const, value: saved })),
    discoverAgents: vi.fn(async () => ({ ok: true as const, value: { agents, platform: 'macos' } as AgentDiscoveryResult })),
    saveAgentInstallations: vi.fn(async (_value: AgentInstallations) => ({ ok: true as const, value: undefined })),
  }
  return { gateway, service: createDailyAgentDiscovery(gateway, createScanAdapterRegistry(), agentConfig) }
}

describe('日常安装检测', () => {
  it('必须同时存在安装证据和默认配置根，Desktop 也可满足安装条件', () => {
    expect(activeAgentIds({ codex: { configRoot: null, editions: { cli: installed } } })).toEqual([])
    expect(activeAgentIds({ codex: { configRoot: '/home/.codex', editions: { cli: missing } } })).toEqual([])
    expect(activeAgentIds({ codex: { configRoot: '/home/.codex', editions: { desktop: installed } } })).toEqual(['codex'])
  })
  it('新增安装进入有效范围，明确卸载退出，且不沿用手动覆盖', async () => {
    const { service, gateway } = setup([codex])
    const added = await service.refresh()
    expect(added.ok && activeAgentIds(added.value)).toEqual(['codex'])
    const removal = setup([{ ...codex, editions: { cli: missing } }], { codex: { configRoot: codex.configRoot, editions: { cli: { ...installed, manualAdjust: true } } } })
    const removed = await removal.service.refresh()
    expect(removed.ok && activeAgentIds(removed.value)).toEqual([])
    expect(gateway.saveAgentInstallations).toHaveBeenCalledOnce()
  })
  it('配置目录删除也会退出范围', async () => {
    const { service } = setup([{ ...codex, configRoot: null }], previous)
    const result = await service.refresh()
    expect(result.ok && activeAgentIds(result.value)).toEqual([])
  })
  it.each(['timeout', 'executionFailed'] as const)('%s 不把此前已安装的 CLI 标成卸载', async status => {
    const { service } = setup([{ ...codex, editions: { cli: { ...missing, launch: { command: 'codex', commandPath: null, status, checkedAt: '' } } } }], previous)
    const result = await service.refresh()
    expect(result.ok && activeAgentIds(result.value)).toEqual(['codex'])
  })
  it('目录读取错误保留上次状态，但其他 Agent 仍可加入', async () => {
    const { service } = setup([{ ...codex, configRoot: null, directoryError: { code: 'operationFailed', params: {} } }, { ...codex, agentId: 'claude', configRoot: '/home/.claude' }], previous)
    const result = await service.refresh()
    expect(result.ok && activeAgentIds(result.value)).toEqual(['claude', 'codex'])
  })
  it('启动和手动并发检测合并，完成后可以再次刷新', async () => {
    const { service, gateway } = setup([codex])
    const first = service.refresh()
    expect(service.refresh()).toBe(first)
    await first
    expect(gateway.discoverAgents).toHaveBeenCalledOnce()
    await service.refresh()
    expect(gateway.discoverAgents).toHaveBeenCalledTimes(2)
  })
  it('检测抛错不写入状态，保存失败不返回新结果', async () => {
    const { service, gateway } = setup([codex], previous)
    gateway.discoverAgents.mockRejectedValueOnce(Error('unavailable'))
    expect((await service.refresh()).ok).toBe(false)
    expect(gateway.saveAgentInstallations).not.toHaveBeenCalled()
    gateway.saveAgentInstallations.mockRejectedValueOnce(Error('disk'))
    expect((await service.refresh()).ok).toBe(false)
  })
})

it('项目读取范围随有效安装变化，移除一个 Agent 不影响另一个的同路径项目', async () => {
  const { createProjectDiscoveryServices } = await import('./project-discovery')
  const registry = createScanAdapterRegistry()
  const read = vi.fn(async () => ({ directories: [], files: [], incomplete: false }))
  for (const id of ['claude', 'codex'] as const) {
    registry.get(id)!.interpretProjectHistory = () => ({ incomplete: false, projects: [{ agentId: id, source: 'test', path: '/same/project', sessionIds: [id] }] })
  }
  const make = (state: AgentInstallations) => createProjectDiscoveryServices(activeAgentIds(state).map(id => registry.get(id)!), read)
  const both: AgentInstallations = { ...previous, claude: { configRoot: '/home/.claude', editions: { cli: installed } } }
  expect((await make(both).load()).projects).toHaveLength(2)
  read.mockClear()
  const removed = make(previous)
  expect((await removed.load()).projects.map(project => project.agentId)).toEqual(['codex'])
  expect(read).toHaveBeenCalledOnce()
  read.mockClear()
  expect((await make({}).load()).projects).toEqual([])
  expect(read).not.toHaveBeenCalled()
})

it('过期发现标识不提交，Pi 新标识正常保存并进入有效范围', async () => {
  const stale = { ...previous, retiredAgent: { configRoot: '/home/.pi/agent', editions: { cli: installed } } } as AgentInstallations
  const pi: AgentInstallation = { agentId: 'pi', configRoot: '/home/.pi/agent', targetRoot: '/home/.pi/agent', editions: { cli: installed } }
  const { service, gateway } = setup([codex, pi], stale)
  gateway.saveAgentInstallations.mockImplementation(async value => {
    if ('retiredAgent' in value) throw Error('invalidRequest')
    return { ok: true, value: undefined }
  })
  const result = await service.refresh()
  expect(result.ok && activeAgentIds(result.value)).toEqual(['codex', 'pi'])
  expect(gateway.saveAgentInstallations.mock.calls[0][0]).not.toHaveProperty('retiredAgent')
})
