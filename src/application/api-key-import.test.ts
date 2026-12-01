import { describe, expect, it, vi } from 'vitest'
import { createApiKeyImportServices, nextApiKeyDisplayName } from './api-key-import'
import { apiServices, selectApiService } from '../domain/providers/catalog'

const request = { providerId: 'kimi', serviceId: 'kimi-payg-china', displayName: '', note: ' note ', value: ' test-key ' }
describe('API key 添加', () => {
  it('新增名称默认使用未占用的两位序号', () => {
    expect(nextApiKeyDisplayName('Kimi', [])).toBe('Kimi-01')
    expect(nextApiKeyDisplayName('Kimi', ['Kimi', 'Kimi-01'])).toBe('Kimi-02')
    expect(nextApiKeyDisplayName('Kimi', ['kimi-01', 'Kimi-02'])).toBe('Kimi-03')
  })
  it('通过注册表生成服务商的建议名称', async () => {
    const listApiKeys = vi.fn().mockResolvedValue({ ok: true, value: [{ displayName: 'Kimi' }, { displayName: 'Kimi-01' }] })
    const services = createApiKeyImportServices({ listApiKeys }, async () => {})
    await expect(services.suggestName!('kimi')).resolves.toEqual({ ok: true, value: 'Kimi-02' })
  })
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
    expect(apiServices.every(item => (!item.modelsUrl || item.modelsUrl.startsWith('https://')) && Object.values(item.endpoints).every(endpoint => endpoint.baseUrl.startsWith('https://')))).toBe(true)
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

it('备注更新校验长度、单行输入并保留错误结果', async () => {
  const updateApiKeyNote = vi.fn().mockResolvedValue({ ok: true, value: 'note' })
  const services = createApiKeyImportServices({ updateApiKeyNote }, async () => {})
  expect(await services.updateNote!('record', ' note ')).toEqual({ ok: true, value: 'note' })
  expect(updateApiKeyNote).toHaveBeenCalledWith('record', 'note')
  for (const note of ['bad\nnote', '测'.repeat(700)]) expect((await services.updateNote!('record', note)).ok).toBe(false)
  expect(updateApiKeyNote).toHaveBeenCalledTimes(1)
  updateApiKeyNote.mockRejectedValue(new Error('failed'))
  expect((await services.updateNote!('record', '')).ok).toBe(false)
})

it('改名校验非空及字符长度，按记录 ID 保存并返回最终名称', async () => {
  const updateApiKeyName = vi.fn().mockResolvedValue({ ok: true, value: 'Work-01' })
  const services = createApiKeyImportServices({ updateApiKeyName }, async () => {})
  expect(await services.updateName!('record', ' Work ')).toEqual({ ok: true, value: 'Work-01' })
  expect(updateApiKeyName).toHaveBeenCalledWith('record', 'Work')
  for (const name of [' ', 'bad\nname', '测'.repeat(51)]) expect((await services.updateName!('record', name)).ok).toBe(false)
  expect(updateApiKeyName).toHaveBeenCalledTimes(1)
  updateApiKeyName.mockRejectedValue(new Error('failed'))
  expect((await services.updateName!('record', 'Work')).ok).toBe(false)
})
