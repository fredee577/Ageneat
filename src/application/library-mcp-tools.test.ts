import { describe, expect, it, vi } from 'vitest'
import { createMcpLibraryServices } from './library-mcp-import'
import { createMcpProbe } from './mcp-probe'
import type { McpProbeGateway } from './ports/mcp-probe-gateway'
import type { InstructionDocument } from '../contracts/library-instruction'

const document: InstructionDocument = { body: '{"url":"https://example.test/mcp"}', tags: [], checksum: 'original' }
function setup() {
  const gateway: McpProbeGateway = {
    open: vi.fn(async () => ({ sessionId: 'session', transport: 'streamableHttp' as const, serverInfo: { name: 'demo', version: '1' }, protocolVersion: '2025-03-26', capabilities: { tools: {} }, elapsedMs: 1 })),
    list: vi.fn(async () => ({ status: 'success' as const, items: [{ name: 'test', description: 'description', inputSchema: {} }], error: null, elapsedMs: 1 })),
    close: vi.fn(async () => {}),
  }
  const saveLibraryMcpTools = vi.fn(async () => ({ ok: true as const, value: document }))
  const services = createMcpLibraryServices({ saveLibraryMcpTools }, createMcpProbe(gateway))
  return { gateway, saveLibraryMcpTools, fetch: () => services.fetchTools!('mcp/demo', '~/.ageneat/library/mcp/demo', document) }
}
describe('MCP 工具清单入库', () => {
  it('只读取工具并关闭会话，保存名称说明及配置校验值', async () => {
    const { gateway, saveLibraryMcpTools, fetch } = setup()
    await fetch()
    expect(gateway.open).toHaveBeenCalledExactlyOnceWith(JSON.parse(document.body), true)
    expect(gateway.list).toHaveBeenCalledExactlyOnceWith('session', 'tools')
    expect(gateway.close).toHaveBeenCalledExactlyOnceWith('session')
    expect(saveLibraryMcpTools).toHaveBeenCalledWith({ resourceId: 'mcp/demo', path: '~/.ageneat/library/mcp/demo', expectedChecksum: 'original', tools: [{ name: 'test', description: 'description', sizeBytes: new TextEncoder().encode(JSON.stringify({ name: 'test', description: 'description', inputSchema: {} })).byteLength }] })
  })
  it('大小包含完整 Schema 和中文 UTF-8 字节', async () => {
    const { gateway, saveLibraryMcpTools, fetch } = setup()
    const tool = { name: 'test', description: '中文描述', inputSchema: { type: 'object', properties: { prompt: { type: 'string' } } } }
    vi.mocked(gateway.list).mockResolvedValue({ status: 'success', items: [tool], error: null, elapsedMs: 1 })
    await fetch()
    expect(saveLibraryMcpTools).toHaveBeenCalledWith(expect.objectContaining({ tools: [expect.objectContaining({ sizeBytes: new TextEncoder().encode(JSON.stringify(tool)).byteLength })] }))
  })
  it('成功的空清单仍保存', async () => {
    const { gateway, saveLibraryMcpTools, fetch } = setup()
    vi.mocked(gateway.list).mockResolvedValue({ status: 'success' as const, items: [], error: null, elapsedMs: 1 })
    await fetch()
    expect(saveLibraryMcpTools.mock.calls).toHaveLength(1)
  })
  it.each([401, 403])('保留 HTTP %s 供界面区分，不写入失败结果', async status => {
    const { gateway, saveLibraryMcpTools, fetch } = setup()
    vi.mocked(gateway.open).mockRejectedValue({ code: 'authenticationFailed', httpStatus: status })
    await expect(fetch()).rejects.toEqual({ code: 'authenticationFailed', httpStatus: status })
    expect(saveLibraryMcpTools).not.toHaveBeenCalled()
  })
  it('缺失环境变量不误报连接错误', async () => {
    const { gateway, fetch } = setup()
    vi.mocked(gateway.open).mockRejectedValue({ code: 'missingEnvironmentVariable' })
    await expect(fetch()).rejects.toMatchObject({ code: 'missingEnvironmentVariable' })
  })
  it('分页未完成不保存部分清单，并释放连接', async () => {
    const { gateway, saveLibraryMcpTools, fetch } = setup()
    vi.mocked(gateway.list).mockResolvedValue({ status: 'incomplete', items: [{ name: 'partial' }], error: { code: 'timeout' }, elapsedMs: 1 })
    await expect(fetch()).rejects.toMatchObject({ code: 'timeout' })
    expect(saveLibraryMcpTools).not.toHaveBeenCalled()
    expect(gateway.close).toHaveBeenCalled()
  })
})
