import { describe, expect, it, vi } from 'vitest'
import { checkLatestVersion, createLatestVersionChecker } from './agent-version-check'

describe('最新版本检查', () => {
  it('将 npm dist-tags 来源交给原生受限读取', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { status: 'available', version: '0.160.0' } })
    await expect(checkLatestVersion({ kind: 'npmDistTag', packageName: '@openai/codex', tag: 'latest' }, read)).resolves.toEqual({ status: 'available', version: '0.160.0' })
    expect(read).toHaveBeenCalledWith({ kind: 'npmDistTag', packageName: '@openai/codex', tag: 'latest' })
  })

  it('从 PyPI info.version 读取非 npm Agent 的版本', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { status: 'available', version: '1.2.3' } })
    await expect(checkLatestVersion({ kind: 'pypi', packageName: 'hermes-agent' }, read)).resolves.toEqual({ status: 'available', version: '1.2.3' })
  })

  it('保留原生返回的超时状态', async () => {
    const read = vi.fn().mockResolvedValue({ ok: true, value: { status: 'timeout' } })
    await expect(checkLatestVersion({ kind: 'npmDistTag', packageName: 'openclaw', tag: 'latest' }, read)).resolves.toEqual({ status: 'timeout' })
  })

  it('没有版本来源的 Agent 不发起网络请求', async () => {
    const read = vi.fn()
    const checker = createLatestVersionChecker({ get: () => undefined, has: () => false }, read)
    await expect(checker('piAgent')).resolves.toEqual({ status: 'unsupported' })
    expect(read).not.toHaveBeenCalled()
  })
})
