import { expect, it, vi } from 'vitest'
import { parse } from 'smol-toml'
import { createAdapterRegistry } from '../app/adapter-registry'
import { createResourceDeleteServices } from './library-resource-delete'
import type { ResourceDeletePreview, ResourceDeleteRequest } from '../contracts/resource-delete'

it.each(['claude', 'codex'] as const)('%s 删除只移除目标 MCP，Adapter 保留其他配置', async agent => {
  const path = agent === 'claude' ? '.mcp.json' : '.codex/config.toml'
  const key = agent === 'claude' ? 'mcpServers' : 'mcp_servers'
  const text = agent === 'claude' ? '{"other":true,"mcpServers":{"demo":{"command":"modified"},"keep":{"command":"keep"}}}' : 'other=true\n[mcp_servers.demo]\ncommand="modified"\n[mcp_servers.keep]\ncommand="keep"\n'
  const preview: ResourceDeletePreview = { resourceId: 'mcp/demo', checksum: 'preview', items: [], configurations: [{
    root: '/project', agentId: agent, check: { modifiedPaths: [], lockHash: '', files: [{ path, hash: 'current', bytes: [...new TextEncoder().encode(text)] }],
      outputs: [{ path, ownedKeys: [], entries: [{ resourceId: 'mcp/demo', keyPath: [key, 'demo'], value: { command: 'original' } }] }] },
  }] }
  const remove = vi.fn(async (_request: ResourceDeleteRequest) => ({ ok: true as const, value: undefined }))
  const onDeleted = vi.fn()
  const service = createResourceDeleteServices(createAdapterRegistry(), { prepareDeleteLibraryMcp: async () => ({ ok: true, value: preview }), deleteLibraryMcp: remove }, onDeleted)
  const prepared = await service.prepare('mcp/demo')
  expect(prepared.ok && prepared.value).not.toHaveProperty('configurations')
  expect(remove).not.toHaveBeenCalled()
  expect((await service.remove({ resourceId: 'mcp/demo', checksum: 'stale' })).ok).toBe(false)
  expect((await service.remove({ resourceId: 'mcp/demo', checksum: 'preview' })).ok).toBe(true)
  const write = remove.mock.calls[0][0].configurations![0].write
  const result = new TextDecoder().decode(new Uint8Array(write.bytes))
  expect(agent === 'claude' ? JSON.parse(result) : parse(result)).toEqual({ other: true, [key]: { keep: { command: 'keep' } } })
  expect(write.expectedHash).toBe('current')
  expect(onDeleted).toHaveBeenCalledOnce()
})
it('Skill 删除继续使用原入口，不附带 MCP 配置写入', async () => {
  const remove = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const service = createResourceDeleteServices(createAdapterRegistry(), { prepareDeleteLibrarySkill: async () => ({ ok: true, value: { resourceId: 'skill/demo', checksum: 'preview', items: [] } }), deleteLibrarySkill: remove }, vi.fn())
  await service.prepare('skill/demo')
  expect((await service.remove({ resourceId: 'skill/demo', checksum: 'preview' })).ok).toBe(true)
  expect(remove).toHaveBeenCalledWith({ resourceId: 'skill/demo', checksum: 'preview', configurations: [] })
})
