import { expect, it } from 'vitest'
import { resolveModelInfo } from './model-info'

it('DeepSeek 部分接口信息补全内置上下文与能力，不修改接口数据', () => {
  const fetched = { inputModalities: ['text'], outputModalities: ['text'] }
  const before = structuredClone(fetched)
  const info = resolveModelInfo('deepseek', 'deepseek-flash', fetched)
  expect(info.metadata.inputModalities).toEqual(['text'])
  expect(info.metadata.contextWindow).toBe(1048576)
  expect(info.metadata.maxOutputTokens).toBe(393216)
  expect(info.capabilities).toContain('toolCalling')
  expect(fetched).toEqual(before)
})
it('Kimi 接口上下文优先，补全输入输出与能力', () => {
  const info = resolveModelInfo('kimi', 'kimi-k2.6', { contextWindow: 12345 })
  expect(info.metadata.contextWindow).toBe(12345)
  expect(info.metadata.inputModalities).toEqual(['text', 'image', 'video'])
  expect(info.metadata.outputModalities).toEqual(['text'])
  expect(info.capabilities).toContain('reasoning')
  expect(info.metadata.maxOutputTokens).toBe(262144)
})
it('明确禁用与空数组不被内置值覆盖', () => {
  const info = resolveModelInfo('deepseek', 'deepseek-flash', { reasoning: false, inputModalities: [], maxOutputTokens: 0 })
  expect(info.capabilities).not.toContain('reasoning')
  expect(info.metadata.effortLevels).toBeUndefined()
  expect(info.metadata.inputModalities).toEqual([])
  expect(info.metadata.maxOutputTokens).toBe(0)
})
it('未知型号不借用其他模型资料', () => {
  const info = resolveModelInfo('kimi', 'unknown', { maxInputTokens: 1000 })
  expect(info.metadata.maxInputTokens).toBe(1000)
  expect(info.metadata.contextWindow).toBeUndefined()
  expect(info.metadata.inputModalities).toBeUndefined()
  expect(info.capabilities).toEqual([])
})

it('API 档位优先且明确无思考时不补回内置档位', () => {
  expect(resolveModelInfo('openai', 'gpt-6.2-sol').metadata.effortLevels).toContain('xhigh')
  expect(resolveModelInfo('openai', 'gpt-6.2-sol', { effortLevels: ['low'] }).metadata.effortLevels).toEqual(['low'])
  expect(resolveModelInfo('openai', 'gpt-6.2-sol', { reasoning: false }).metadata.effortLevels).toBeUndefined()
})

it('MiniMax M3 仅有思考开关，M3.1 从模型库补全具体档位', () => {
  const m3 = resolveModelInfo('minimax', 'MiniMax-M3')
  expect(m3.capabilities).toContain('reasoning')
  expect(m3.metadata.effortLevels).toBeUndefined()
  expect(resolveModelInfo('minimax', 'MiniMax-M3.1-Flash').metadata.effortLevels).toEqual(['low', 'medium', 'high', 'xhigh', 'max'])
})
