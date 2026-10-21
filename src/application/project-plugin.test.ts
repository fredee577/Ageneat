import { expect, it, vi } from 'vitest'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import { CodexAdapter } from '../adapters/codex/adapter'
import { createProjectPluginServices } from './project-plugin'
import type { ProjectFile } from '../contracts/project-write'
import { parse } from 'smol-toml'

for (const agent of ['claude', 'codex'] as const) {
  it(`${agent}: 原生条目加载、开关写入及过期基准保护`, async () => {
    const adapter = agent === 'claude' ? new ClaudeAdapter() : new CodexAdapter()
    const file: ProjectFile = { path: agent === 'claude' ? '.claude/settings.json' : '.codex/config.toml', hash: 'first', bytes: [...new TextEncoder().encode(agent === 'claude' ? '{"enabledPlugins":{"demo":true},"other":42}' : 'plugins = { demo = { enabled = true, custom = 42 } }\n')] }
    const write = vi.fn(async () => ({ ok: true as const, value: undefined }))
    const services = createProjectPluginServices({ get: () => adapter, has: () => true }, async () => ({ ok: true, value: [file] }), write)
    const loaded = await services.loadProjectPlugins('/project', agent)
    if (!loaded.ok) throw Error('Load failed')
    expect(loaded.value[0].enabled).toBe(true)
    expect((await services.setProjectPluginEnabled('/project', agent, loaded.value[0], false)).ok).toBe(true)
    const request = write.mock.calls[0] as unknown as [import('../contracts/project-plugin').ProjectPluginWrite]
    const content = new TextDecoder().decode(new Uint8Array(request[0].file.bytes!))
    expect(agent === 'claude' ? JSON.parse(content) : parse(content)).toEqual(agent === 'claude' ? { enabledPlugins: { demo: false }, other: 42 } : { plugins: { demo: { enabled: false, custom: 42 } } })
    file.hash = 'external'
    expect((await services.setProjectPluginEnabled('/project', agent, loaded.value[0], false)).ok).toBe(false)
    expect(write).toHaveBeenCalledTimes(1)
  })
}

it('存在配置但未返回内容时报告读取失败，不伪装成空列表', async () => {
  for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
    const services = createProjectPluginServices({ get: () => adapter, has: () => true }, async () => ({
      ok: true, value: [{ path: adapter.agentId === 'claude' ? '.claude/settings.json' : '.codex/config.toml', hash: 'exists', bytes: null }],
    }), vi.fn())
    expect((await services.loadProjectPlugins('/project', adapter.agentId)).ok).toBe(false)
  }
})

it('Plugin 简称仅用于展示，完整市场标识保持独立用于写入', () => {
  for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
    const content = adapter.agentId === 'claude'
      ? '{"enabledPlugins":{"demo@market-one":true,"demo@market-two":false}}'
      : '[plugins."demo@market-one"]\nenabled = true\n[plugins."demo@market-two"]\nenabled = false\n'
    const plugins = adapter.projectPlugins([{ path: adapter.agentId === 'claude' ? '.claude/settings.json' : '.codex/config.toml', hash: 'hash', bytes: [...new TextEncoder().encode(content)] }])
    expect(plugins.map(plugin => plugin.name)).toEqual(['demo', 'demo'])
    expect(plugins.map(plugin => plugin.identifier)).toEqual(['demo@market-one', 'demo@market-two'])
  }
})

it('原生 Plugin 按完整标识标记 Lock 归属，纳管后仍可编辑', async () => {
  for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
    const claude = adapter.agentId === 'claude'
    const path = claude ? '.claude/settings.json' : '.codex/config.toml'
    const file = { path, hash: 'hash', bytes: [...new TextEncoder().encode(claude ? '{"enabledPlugins":{"demo@one":false,"demo@two":true,"unknown":null}}' : '[plugins."demo@one"]\nenabled=false\n[plugins."demo@two"]\nenabled=true\n[plugins.unknown]\nother=1\n')] }
    const lock: import('../contracts/project-write').ProjectLock = { schemaVersion: '1', projectId: 'p', agentId: adapter.agentId, updatedAt: '', resources: [], outputs: [{ path, ownedKeys: claude ? ['demo@one'] : ['demo@two'], ...(claude ? {} : { pluginKeys: ['demo@one'] }) }] }
    const read = vi.fn(async () => ({ ok: true as const, value: lock as typeof lock | null }))
    const services = createProjectPluginServices({ get: () => adapter, has: () => true }, async () => ({ ok: true, value: [file] }), vi.fn(), undefined, read)
    expect(await services.loadExistingProjectPlugins('/p', adapter.agentId)).toMatchObject({ ok: true, value: [{ identifier: 'demo@one', managed: true }, { identifier: 'demo@two', managed: false }, { identifier: 'unknown', enabled: null, managed: false }] })
    expect(await services.loadProjectPlugins('/p', adapter.agentId)).toMatchObject({ ok: true, value: [{ managed: true }, { managed: false }, { managed: false }] })
    read.mockResolvedValue({ ok: true, value: null })
    const result = await services.loadExistingProjectPlugins('/p', adapter.agentId)
    expect(result.ok && result.value.length).toBe(3)
    expect(await services.loadProjectPlugins('/p', adapter.agentId)).toMatchObject({ ok: true, value: [{ managed: false }, { managed: false }, { managed: false }] })
    read.mockResolvedValueOnce({ ok: false, error: { code: 'operationFailed', params: {} } } as never)
    expect((await services.loadProjectPlugins('/p', adapter.agentId)).ok).toBe(false)
  }
})
