import { expect, it } from 'vitest'
import { apiProviders } from './catalog'
import { findModel, findModelCategory, modelCatalog, modelCategories, modelProtocolOverride } from './models'
import { selectApiProtocol } from '../../adapters/api-configuration'

it('仅 Language 实现，保留分类为空', () => {
  expect(findModelCategory('language')).toBeDefined()
  for (const id of ['image', 'video', 'tts', 'stt', 'audio', 'embedding']) {
    expect(modelCategories[id]).toEqual({})
    expect(findModelCategory(id)).toBeUndefined()
  }
})
it('模型资料遵循分类定义并附带来源', () => {
  for (const [providerId, provider] of Object.entries(modelCatalog.providers)) {
    expect(apiProviders.some(item => item.id === providerId)).toBe(true)
    for (const model of Object.values(provider.models)) {
      const category = findModelCategory(model.category)!
      expect(category).toBeDefined()
      for (const field of ['inputModalities', 'outputModalities', 'capabilities'] as const) {
        for (const value of model[field] ?? []) expect(category[field]).toContain(value)
      }
      for (const [key, value] of Object.entries(model.parameters ?? {})) {
        expect(category.parameters).toContain(key)
        expect(value).toBeGreaterThan(0)
      }
      expect(model.sources.length).toBeGreaterThan(0)
    }
  }
})
it('未收录模型和未声明例外继承服务，不因缺失能力禁止写入', () => {
  expect(findModel('kimi', 'unknown')).toBeUndefined()
  expect(findModel('constructor', 'toString')).toBeUndefined()
  expect(modelProtocolOverride(findModel('kimi', 'kimi-k2.7-code'), 'kimi-payg-china')).toBeUndefined()
  expect(selectApiProtocol(['anthropicMessages'], { anthropicMessages: { baseUrl: 'https://example.com' } }, [undefined])).toBe('anthropicMessages')
})
it('例外按服务生效，所有角色取交集且不能新增服务协议', () => {
  const model = { category: 'language' as const, sources: [], verifiedAt: '', protocolOverrides: { special: { supportedProtocols: ['openaiChat' as const] } } }
  expect(modelProtocolOverride(model, 'other')).toBeUndefined()
  const endpoints = { openaiChat: { baseUrl: 'https://example.com' }, openaiResponses: { baseUrl: 'https://example.com' } }
  expect(selectApiProtocol(['openaiResponses', 'openaiChat'], endpoints, [undefined, modelProtocolOverride(model, 'special')])).toBe('openaiChat')
  expect(() => selectApiProtocol(['openaiResponses'], endpoints, [['openaiChat']])).toThrow('unsupported')
  expect(() => selectApiProtocol(['anthropicMessages'], endpoints, [['anthropicMessages']])).toThrow('unsupported')
  expect(() => selectApiProtocol(['openaiChat'], endpoints, [[]])).toThrow('unsupported')
})
