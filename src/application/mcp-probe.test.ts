import { describe, expect, it, vi } from 'vitest'
import { createMcpProbe } from './mcp-probe'
import type { McpProbeGateway } from './ports/mcp-probe-gateway'

function fixture() {
  const gateway: McpProbeGateway = {
    open: vi.fn(async () => ({ sessionId: 'test', transport: 'stdio' as const, serverInfo: { name: 'test', version: '1' }, protocolVersion: '2025-03-26', capabilities: { tools: {} }, elapsedMs: 1 })),
    list: vi.fn(async () => ({ status: 'success' as const, items: [], elapsedMs: 1, error: null })),
    close: vi.fn(async () => {}),
  }
  return { gateway, probe: createMcpProbe(gateway) }
}
describe('MCP 连通性检查', () => {
  it('整轮只握手一次，并在获取四种清单后关闭', async () => {
    const { gateway, probe } = fixture()
    const result = await probe.run({ command: 'test' })
    expect(result.handshake.status).toBe('success')
    expect(gateway.open).toHaveBeenCalledTimes(1)
    expect(vi.mocked(gateway.list).mock.calls.map(args => args[1])).toEqual(['tools', 'prompts', 'resources', 'resourceTemplates'])
    expect(gateway.close).toHaveBeenCalledExactlyOnceWith('test')
  })
  it('支持独立握手、后续读取及显式关闭，不重复握手', async () => {
    const { gateway, probe } = fixture()
    await probe.connect({ command: 'test' })
    expect(gateway.list).not.toHaveBeenCalled()
    expect(gateway.close).not.toHaveBeenCalled()
    await probe.list('test', ['tools', 'tools'])
    await probe.close('test')
    expect(gateway.open).toHaveBeenCalledTimes(1)
    expect(gateway.list).toHaveBeenCalledTimes(1)
  })
  it('握手失败不继续获取清单，不暴露原始错误', async () => {
    const { gateway, probe } = fixture()
    vi.mocked(gateway.open).mockRejectedValue(new Error('Authorization: secret'))
    const result = await probe.run({ url: 'https://example.test' })
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(result.handshake.status).toBe('failed')
    expect(gateway.list).not.toHaveBeenCalled()
  })
  it('单项失败仍读取后续清单并保留结果', async () => {
    const { gateway, probe } = fixture()
    vi.mocked(gateway.list).mockRejectedValueOnce({ code: 'authenticationFailed', httpStatus: 403, message: 'secret' })
    const result = await probe.run({ command: 'test' })
    expect(result.lists.tools?.error).toEqual({ code: 'authenticationFailed', httpStatus: 403 })
    expect(result.lists.prompts?.status).toBe('success')
    expect(gateway.close).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result)).not.toContain('secret')
  })
  it('只测试握手也会自动清理', async () => {
    const { gateway, probe } = fixture()
    await probe.run({ command: 'test' }, [])
    expect(gateway.list).not.toHaveBeenCalled()
    expect(gateway.close).toHaveBeenCalledTimes(1)
  })
})

it('独立提取 run 调用仍有效，清理失败保留已获得结果', async () => {
  const { gateway, probe } = fixture()
  vi.mocked(gateway.close).mockRejectedValue(new Error('secret'))
  const { run } = probe
  const result = await run({ command: 'test' })
  expect(result.handshake.status).toBe('success')
  expect(result.lists.tools?.status).toBe('success')
  expect(result.cleanupError?.code).toBe('cleanupFailed')
  expect(JSON.stringify(result)).not.toContain('secret')
})
