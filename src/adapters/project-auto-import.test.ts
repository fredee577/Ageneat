import boundaries from './agent-boundaries.json'
import { expect, it } from 'vitest'
import { ClaudeAdapter } from './claude/adapter'
import { CodexAdapter } from './codex/adapter'
const bytes = (text: string) => [...new TextEncoder().encode(text)]
for (const adapter of [new ClaudeAdapter(), new CodexAdapter()]) {
  it(`${adapter.agentId} 自动发现隔离无效 MCP 条目，不校对资源内容`, () => {
    expect(adapter.projectImportPaths.skillRoot).toBe(boundaries[adapter.agentId].projectSkillRoot)
    const text = adapter.agentId === 'claude' ? '{"mcpServers":{"good":{"command":"demo"},"bad":false}}' : '[mcp_servers]\nbad=false\n[mcp_servers.good]\ncommand="demo"'
    const result = adapter.discoverProjectImports({ skills: [{ name: 'demo', path: `${adapter.projectImportPaths.skillRoot}/demo` }], files: [{ path: adapter.projectImportPaths.mcpPaths[0], bytes: bytes(text), hash: 'config' }], issues: [] })
    expect(result.candidates.find(item => item.name === 'good')?.error).toBeUndefined()
    expect(result.candidates.find(item => item.name === 'bad')?.error).toBe('invalidEntry')
    expect(result.candidates[0].resourceId).toBe('skill/demo'); expect(result.issues).toEqual([])
    const invalid = adapter.discoverProjectImports({ skills: [], files: [{ path: 'config', bytes: bytes('not valid {'), hash: 'config' }], issues: [] })
    expect(invalid.issues[0].reason).toBe('invalidConfig')
  })
}

it('所有原生 Adapter 显式声明原生和兼容 Skill 路径', () => {
  for (const boundary of Object.values(boundaries).filter(value => value.nativeAgent)) {
    expect(boundary).toHaveProperty('projectSkillRoot')
    expect(boundary).toHaveProperty('projectCompatibleSkillRoots')
    expect(Array.isArray((boundary as { projectCompatibleSkillRoots: string[] }).projectCompatibleSkillRoots)).toBe(true)
  }
  expect(boundaries.claude.projectCompatibleSkillRoots).toEqual([])
  expect(boundaries.codex.projectCompatibleSkillRoots).toEqual(['.agents/skills'])
})
it('同名 Skill 自动入库只采用原生目录候选', () => {
  const adapter = new CodexAdapter()
  const result = adapter.discoverProjectImports({ skills: [{ name: 'demo', path: '.codex/skills/demo' }, { name: 'demo', path: '.agents/skills/demo' }], files: [], issues: [] })
  expect(result.candidates.map(row => row.path)).toEqual(['.codex/skills/demo'])
})

it.each([new ClaudeAdapter(), new CodexAdapter()])('自动入库跳过 lock 中的条目，保留同配置新增 MCP：$agentId', adapter => {
  const path = adapter.projectImportPaths.mcpPaths[0]
  const key = adapter.agentId === 'claude' ? 'mcpServers' : 'mcp_servers'
  const text = adapter.agentId === 'claude' ? '{"mcpServers":{"owned":false,"fresh":{"command":"demo"}}}' : '[mcp_servers]\nowned=false\n[mcp_servers.fresh]\ncommand="demo"'
  const lock = { schemaVersion: '1.0', projectId: 'p', agentId: adapter.agentId, updatedAt: '', resources: [], outputs: [{ path, ownedKeys: [], entries: [{ resourceId: 'mcp/owned', keyPath: [key, 'owned'], value: {} }] }] }
  const result = adapter.discoverProjectImports({ lock, skills: [], files: [{ path, bytes: bytes(text), hash: 'config' }], issues: [] })
  expect(result.candidates.map(item => item.name)).toEqual(['fresh'])
  expect(result.issues).toEqual([])
})
