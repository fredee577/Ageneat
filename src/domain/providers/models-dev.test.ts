import { expect, it } from 'vitest'
import { normalizeModelsDevModel } from './models-dev'
import { findModel } from './models'

const model = { id: 'sample', modalities: { input: ['text', 'image', 'pdf'], output: ['text'] }, reasoning: true, tool_call: true, limit: { context: 1000000, output: 262144 } }
it('转换资料字段并过滤当前不支持的模态，不执行外部扩展字段', () => {
  const result = normalizeModelsDevModel({ ...model, experimental: { command: 'never execute' }, apiKey: 'never copy' })!
  expect(result.parameters).toEqual({ contextWindow: 1000000, maxOutputTokens: 262144 })
  expect(result.inputModalities).toEqual(['text', 'image'])
  expect(result.capabilities).toEqual(['chat', 'reasoning', 'toolCalling'])
  expect(result).not.toHaveProperty('experimental')
  expect(result).not.toHaveProperty('apiKey')
})
it('只接收已知思考档位，预算不转换成档位，默认值保持未知', () => {
  const result = normalizeModelsDevModel({ ...model, reasoning_options: [{ type: 'budget_tokens', max: 30000 }, { type: 'effort', values: ['low', 'max', 'max', 'invented'] }] })!
  expect(result.capabilityOptions?.reasoning).toEqual({ effortLevels: ['low', 'max'] })
  expect(result.capabilityOptions?.reasoning?.defaultEffort).toBeUndefined()
  const toggle = normalizeModelsDevModel({ ...model, reasoning_options: [{ type: 'toggle' }] })!
  expect(toggle.capabilityOptions?.reasoning?.canDisable).toBe(true)
})
it('拒绝越界限制与非语言模型，缺失字段不采用虚构默认值', () => {
  expect(normalizeModelsDevModel({ ...model, limit: { context: -1, output: 1e12 } })?.parameters).toEqual({ contextWindow: undefined, maxOutputTokens: undefined })
  expect(normalizeModelsDevModel({ ...model, type: 'decision' })).toBeUndefined()
  expect(normalizeModelsDevModel({ ...model, modalities: { output: ['text', 'image'] } })).toBeUndefined()
  expect(normalizeModelsDevModel(null)).toBeUndefined()
})
it('同一模型按服务精确定位，未知服务不回退至其他套餐', () => {
  expect(findModel('kimi', 'k3', 'kimi-coding-china')?.capabilityOptions?.reasoning?.effortLevels).toContain('none')
  expect(findModel('kimi', 'k3', 'kimi-payg-china')).toBeUndefined()
  expect(findModel('kimi', 'kimi-k3', 'unknown')).toBeUndefined()
  expect(findModel('minimax', 'MiniMax-M4', 'minimax-payg-china')?.parameters?.maxOutputTokens).toBe(262144)
})

it('发布日期使用 release_date，不用资料更新时间代替', () => {
  expect(normalizeModelsDevModel({ ...model, release_date: '2026-01-02', last_updated: '2026-12-01' })?.releaseDate).toBe('2026-01-02')
  expect(normalizeModelsDevModel({ ...model, last_updated: '2026-12-01' })?.releaseDate).toBeUndefined()
  expect(normalizeModelsDevModel({ ...model, release_date: 'unknown' })?.releaseDate).toBeUndefined()
})
