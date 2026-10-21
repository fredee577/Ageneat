import { expect, it, vi } from 'vitest'
import { createResourcePreviewReader, libraryPreview } from './resource-preview'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { ResourcePreviewRequest } from '../contracts/resource-preview'
const request: ResourcePreviewRequest = { kind: 'mcp', name: 'demo', resourceId: 'mcp/demo', path: '.mcp.json', scope: 'project', agentId: 'claude', projectPath: '/p' }
it('MCP 展示对应原始条目，保留环境变量值且不显示相邻条目', async () => {
  for (const agentId of ['claude', 'codex'] as const) {
    const text = agentId === 'claude' ? '{"mcpServers":{"demo":{"env":{"TOKEN":"raw-value"}},"other":{"secret":"other"}}}' : '[mcp_servers.demo.env]\nTOKEN="raw-value"\n[mcp_servers.other]\nsecret="other"'
    const read = vi.fn(async () => ({ ok: true as const, value: { text, truncated: false } }))
    const output = await createResourcePreviewReader(createAdapterRegistry(), read)({ ...request, agentId })
    expect(output.text).toContain('raw-value')
    expect(output.text).not.toContain('other')
    expect(read).toHaveBeenCalledTimes(1)
  }
})
it('Library MCP 只展示连接定义，长文本截取并提示', async () => {
  const read = async () => ({ ok: true as const, value: { text: JSON.stringify({ spec: { connection: { command: 'x'.repeat(9000) } } }), truncated: false } })
  const result = await createResourcePreviewReader(createAdapterRegistry(), read)({ ...request, scope: 'library' })
  expect(result.text).toHaveLength(8000)
  expect(result.truncated).toBe(true)
})
it('实际配置路径优先于 Library 路径，不把 Modified 内容冒充 Library 原文', () => {
  const item = libraryPreview({ id: 'skill/demo', kind: 'skill', name: 'demo', path: '~/.ageneat/library/skills/demo', previewPath: '.codex/skills/demo', modified: true, tags: [], description: '', estimatedTokens: 0 })
  expect(item.source).toMatchObject({ native: true, path: '.codex/skills/demo' })
})
it('Plugin 只展示定义，不展示保存的启用状态', async () => {
  const read = async () => ({ ok: true as const, value: { text: JSON.stringify({ spec: { plugin: { version: '1.0', skills: ['demo'] }, enabled: true } }), truncated: false } })
  const result = await createResourcePreviewReader(createAdapterRegistry(), read)({ ...request, scope: 'library', kind: 'plugin' })
  expect(result.text).toContain('1.0')
  expect(result.text).toContain('demo')
  expect(result.text).not.toContain('enabled')
})
