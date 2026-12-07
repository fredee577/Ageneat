import { expect, it } from 'vitest'
import { loadModelCatalog } from './load-model-catalog'
import { findModel } from '../domain/providers/models'

it('读取失败或 JSON 无效时不破坏已加载目录', async () => {
  const previous = findModel('minimax', 'MiniMax-M4')
  await expect(loadModelCatalog(async () => { throw new Error('unavailable') })).rejects.toThrow('unavailable')
  await expect(loadModelCatalog(async () => '{')).rejects.toThrow()
  await expect(loadModelCatalog(async () => 'null')).rejects.toThrow()
  expect(findModel('minimax', 'MiniMax-M4')).toBe(previous)
})
