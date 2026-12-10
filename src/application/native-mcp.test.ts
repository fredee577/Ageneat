import { expect, it, vi } from 'vitest'
import { createNativeMcpServices } from './native-mcp'
import { ClaudeAdapter } from '../adapters/claude/adapter'
import { CodexAdapter } from '../adapters/codex/adapter'
import type { AdapterRegistry } from './ports/adapter-registry'

it.each([{ id: 'claude' as const, adapter: new ClaudeAdapter() }, { id: 'codex' as const, adapter: new CodexAdapter() }])('单项编辑保留其他配置，支持认证辅助字段并拒绝无效 JSON：$id', async ({ id, adapter }) => {
  const toml = id === 'codex'
  const text = toml ? 'model="keep"\n[mcp_servers.github]\nurl="https://example.com/old"\n[mcp_servers.other]\ncommand="node"\n' : JSON.stringify({ keep: true, mcpServers: { github: { url: 'https://example.com/old', headersHelper: 'do-not-execute' }, other: { command: 'node' } } })
  const file = { path: toml ? '.codex/config.toml' : '.claude.json', bytes: [...new TextEncoder().encode(text)], hash: 'original', directory: false }
  const saveNativeMcp = vi.fn(async request => ({ ok: true as const, value: { ...request.file, hash: 'saved' } }))
  const notify = vi.fn()
  const services = createNativeMcpServices('github', { get: () => adapter } as unknown as AdapterRegistry, { readNativeMcp: async () => ({ ok: true, value: file }), saveNativeMcp }, async () => ({ ok: true, value: undefined }), notify)
  const target = { agentId: id, scope: 'user' as const, path: '', filePath: file.path }
  const read = await services.read(target)
  expect(read.ok).toBe(true)
  expect((await services.save({ ...target, body: '{broken', expectedChecksum: 'original' })).ok).toBe(false)
  expect(saveNativeMcp).not.toHaveBeenCalled()
  const body = JSON.stringify({ url: 'https://example.com/new', headersHelper: 'do-not-execute' })
  expect((await services.save({ ...target, body, expectedChecksum: 'original' })).ok).toBe(true)
  const written = new TextDecoder().decode(new Uint8Array(saveNativeMcp.mock.calls[0][0].file.bytes))
  expect(adapter.previewMcp(written, 'other')).toEqual({ command: 'node' })
  expect(adapter.previewMcp(written, 'github')).toEqual(JSON.parse(body))
  expect(written).toContain('keep')
  expect(notify).toHaveBeenCalledOnce()
})
