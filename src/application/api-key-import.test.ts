import { describe, expect, it, vi } from 'vitest'
import { createApiKeyImportServices } from './api-key-import'
import { apiServices, selectApiService } from '../domain/providers/catalog'

const request = { providerId: 'kimi', serviceId: 'kimi-payg-china', displayName: '', note: ' note ', value: ' test-key ' }
describe('API key 添加', () => {
  it('模型请求失败不阻止保存，默认名称和字段独立规范化', async () => {
    const save = vi.fn().mockResolvedValue({ ok: true, value: { recordId: '1', displayName: 'Kimi', maskedValue: '••••' } })
    const services = createApiKeyImportServices({ createManualApiKey: save, fetchApiModels: vi.fn().mockRejectedValue(new Error('network')) }, async () => {})
    expect((await services.fetchModels(request)).ok).toBe(false)
    expect((await services.save(request)).ok).toBe(true)
    expect(save).toHaveBeenCalledWith({ ...request, displayName: 'Kimi', value: 'test-key', note: 'note' })
  })
  it('拒绝伪造服务组合，不调用原生写入', async () => {
    const save = vi.fn()
    const services = createApiKeyImportServices({ createManualApiKey: save }, async () => {})
    expect((await services.save({ ...request, providerId: 'deepseek' })).ok).toBe(false)
    expect((await services.save({ ...request, serviceId: 'unknown' })).ok).toBe(false)
    expect((await services.save({ ...request, value: ' ' })).ok).toBe(false)
    expect(save).not.toHaveBeenCalled()
  })
  it('写入异常返回失败，允许界面恢复重试', async () => {
    const services = createApiKeyImportServices({ createManualApiKey: vi.fn().mockRejectedValue(new Error()) }, async () => {})
    expect((await services.save(request)).ok).toBe(false)
  })
  it('套餐切换保留有效区域，按量付费服务无多余选项', () => {
    expect(selectApiService('kimi', 'codingPlan', 'global').id).toBe('kimi-coding-global')
    expect(selectApiService('deepseek', 'codingPlan', 'china').id).toBe('deepseek-payg')
    expect(new Set(apiServices.map(item => item.id)).size).toBe(apiServices.length)
    expect(apiServices.every(item => item.modelsUrl.startsWith('https://') && item.capabilities.length)).toBe(true)
  })
})

it('获取模型向原生层传递完整密钥，不传展示掩码', async () => {
  const fetchApiModels = vi.fn().mockResolvedValue({ ok: true, value: [] })
  const services = createApiKeyImportServices({ fetchApiModels }, async () => {})
  await services.fetchModels({ serviceId: 'deepseek-payg', value: ' sk-test-1234567890abcdef ' })
  expect(fetchApiModels).toHaveBeenCalledExactlyOnceWith({ serviceId: 'deepseek-payg', value: 'sk-test-1234567890abcdef' })
})

it('重复检查仅向本机传递规范化密钥，空输入不读取', async () => {
  const apiKeyExists = vi.fn().mockResolvedValue({ ok: true, value: true })
  const services = createApiKeyImportServices({ apiKeyExists }, async () => {})
  expect(await services.keyExists!('  ')).toEqual({ ok: true, value: false })
  expect(apiKeyExists).not.toHaveBeenCalled()
  expect(await services.keyExists!(' test-key ')).toEqual({ ok: true, value: true })
  expect(apiKeyExists).toHaveBeenCalledExactlyOnceWith('test-key')
})
