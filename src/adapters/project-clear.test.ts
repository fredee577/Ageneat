import { expect, it } from 'vitest'
import { ClaudeAdapter } from './claude/adapter'
import { CodexAdapter } from './codex/adapter'
import { parse } from 'smol-toml'
import type { ProjectClearCheck } from '../contracts/project-write'
const bytes = (text: string) => [...new TextEncoder().encode(text)]
const decode = (data: number[]) => new TextDecoder().decode(new Uint8Array(data))

it('Claude 清理已登记 Plugin 和 MCP，保留其他条目及字段', () => {
  const check: ProjectClearCheck = { modifiedPaths: [], lockHash: 'lock', outputs: [
    { path: '.claude/settings.json', ownedKeys: ['managed'] },
    { path: '.mcp.json', ownedKeys: ['managed'], entries: [{ resourceId: 'mcp/managed', keyPath: ['mcpServers', 'managed'], value: {} }] },
  ], files: [
    { path: '.claude/settings.json', hash: 'plugin-hash', bytes: bytes('{"enabledPlugins":{"managed":false,"other":true},"other":42}') },
    { path: '.mcp.json', hash: 'mcp-hash', bytes: bytes('{"mcpServers":{"managed":{"command":"modified"},"other":{"command":"keep"}},"other":42}') },
  ] }
  const writes = new ClaudeAdapter().createProjectClearWrites(check)
  expect(writes).toHaveLength(2)
  expect(writes[0].expectedHash).toBe('plugin-hash')
  expect(JSON.parse(decode(writes[0].bytes))).toEqual({ enabledPlugins: { other: true }, other: 42 })
  expect(JSON.parse(decode(writes[1].bytes))).toEqual({ mcpServers: { other: { command: 'keep' } }, other: 42 })
})
it('Codex 在同一 TOML 文件内合并清理，不扩大到非归属配置', () => {
  const check: ProjectClearCheck = { modifiedPaths: [], lockHash: 'lock', outputs: [{ path: '.codex/config.toml', ownedKeys: ['managed'], pluginKeys: ['managed@market'], entries: [{ resourceId: 'mcp/managed', keyPath: ['mcp_servers', 'managed'], value: {} }] }], files: [{ path: '.codex/config.toml', hash: 'config-hash', bytes: bytes('model="keep"\n[plugins."managed@market"]\nenabled=true\n[plugins.other]\nenabled=true\n[mcp_servers.managed]\ncommand="remove"\n[mcp_servers.other]\ncommand="keep"\n') }] }
  const writes = new CodexAdapter().createProjectClearWrites(check)
  expect(writes).toHaveLength(1)
  expect(parse(decode(writes[0].bytes))).toEqual({ model: 'keep', plugins: { other: { enabled: true } }, mcp_servers: { other: { command: 'keep' } } })
  check.files[0].bytes = bytes('invalid = [')
  expect(() => new CodexAdapter().createProjectClearWrites(check)).toThrow()
})
