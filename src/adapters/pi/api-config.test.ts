import { expect, it } from 'vitest'
import { apiConfiguration } from './api-config'

const input = { agentId: 'piAgent', scope: 'user' as const, resourceId: 'apiKey/test', serviceId: 'kimi-payg-china', model: 'kimi-k3.1-pro', catalogModels: ['kimi-k3.1-pro', 'kimi-k3'] }
it('API 优先、内置补全，转换为 Pi 原生字段并过滤非原生模态', () => {
  const request = apiConfiguration.resolve({ ...input, modelDetails: [{ id: input.model, name: 'Kimi Pro', metadata: { contextWindow: 262144, maxOutputTokens: 32768, inputModalities: ['text'], effortLevels: ['low', 'high'] } }] })
  expect(request.inlineModels?.[0]).toEqual({ id: input.model, name: 'Kimi Pro', contextWindow: 262144, maxTokens: 32768, input: ['text'], reasoning: true, thinkingLevelMap: { minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: null } })
  expect(request.inlineModels?.[1]).toMatchObject({ id: 'kimi-k3', contextWindow: 1048576, input: ['text', 'image'], reasoning: true, thinkingLevelMap: { low: 'low', high: 'high', max: 'max' } })
  expect(request).not.toHaveProperty('modelDetails')
})
it('API 明确关闭思考、空模态和空档位不会被内置资料覆盖', () => {
  const request = apiConfiguration.resolve({ ...input, modelDetails: [{ id: input.model, name: input.model, metadata: { reasoning: false, inputModalities: [], effortLevels: [] } }] })
  expect(request.inlineModels?.[0]).toMatchObject({ reasoning: false, input: [] })
  expect(request.inlineModels?.[0]).not.toHaveProperty('thinkingLevelMap')
  const empty = apiConfiguration.resolve({ ...input, modelDetails: [{ id: input.model, name: input.model, metadata: { effortLevels: [] } }] }).inlineModels![0]
  expect(Object.values(empty.thinkingLevelMap!)).toEqual(Array(6).fill(null))
})
it('未知型号不捏造能力；API无效限制拒绝而非回退', () => {
  const unknown = { ...input, model: 'custom', catalogModels: ['custom'] }
  expect(apiConfiguration.resolve(unknown).inlineModels).toEqual([{ id: 'custom' }])
  expect(() => apiConfiguration.resolve({ ...input, modelDetails: [{ id: input.model, name: input.model, metadata: { contextWindow: 0 } }] })).toThrow('invalidRequest')
})
it('不重新 Fetch 时保留已保存能力，新 Fetch 则重新合并', () => {
  const previousInlineModels = [{ id: input.model, contextWindow: 123456, reasoning: false }]
  expect(apiConfiguration.resolve({ ...input, previousInlineModels }).inlineModels?.[0]).toEqual(previousInlineModels[0])
  expect(apiConfiguration.resolve({ ...input, previousInlineModels, modelDetails: [] }).inlineModels?.[0].contextWindow).toBe(1048576)
})
it('none 映射 Pi off；未支持档位显式隐藏', () => {
  const request = apiConfiguration.resolve({ ...input, serviceId: 'openai-payg', model: 'gpt-6-luna', catalogModels: ['gpt-6-luna'] })
  expect(request.inlineModels?.[0].thinkingLevelMap).toEqual({ off: 'none', minimal: null, low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' })
})
