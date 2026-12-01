import { describe, expect, it } from 'vitest'
import { readDailyNavigation, saveDailyNavigation } from './daily-navigation-state'

function memoryStorage() {
  let value: string | null = null
  return { getItem: () => value, setItem: (_key: string, next: string) => { value = next } }
}

describe('日常页面恢复 / Daily page restoration', () => {
  it('当天恢复最后页面，跨日即使不足 24 小时也回首页', () => {
    const storage = memoryStorage()
    saveDailyNavigation(storage, 'agents', new Date(2026, 11, 1, 23, 59))
    expect(readDailyNavigation(storage, new Date(2026, 11, 1, 23, 59, 30))).toBe('agents')
    expect(readDailyNavigation(storage, new Date(2026, 11, 2, 0, 0))).toBe('home')
  })

  it('跨年按本机日期判断，不使用 UTC 日期', () => {
    const storage = memoryStorage()
    const before = new Date(2026, 11, 31, 23, 59)
    before.toISOString = () => { throw new Error('UTC must not be used') }
    saveDailyNavigation(storage, 'library', before)
    expect(readDailyNavigation(storage, before)).toBe('library')
    expect(readDailyNavigation(storage, new Date(2027, 0, 1))).toBe('home')
  })

  it('跨夜继续使用后保存当天日期和最新页面', () => {
    const storage = memoryStorage()
    saveDailyNavigation(storage, 'projects', new Date(2026, 11, 1))
    saveDailyNavigation(storage, 'setting', new Date(2026, 11, 2, 1))
    expect(readDailyNavigation(storage, new Date(2026, 11, 2, 9))).toBe('setting')
  })

  it('首次启动、损坏记录和无效页面回首页', () => {
    const storage = memoryStorage()
    expect(readDailyNavigation(storage)).toBe('home')
    for (const value of ['{', 'null', '42', '{}', '{"page":"agent-edit"}']) {
      storage.setItem('', value)
      expect(readDailyNavigation(storage)).toBe('home')
    }
    saveDailyNavigation(storage, 'library')
    storage.setItem('', storage.getItem()!.replace('library', 'agent-edit'))
    expect(readDailyNavigation(storage)).toBe('home')
  })

  it('存储拒绝访问时不阻止使用', () => {
    const storage = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('quota') } }
    expect(readDailyNavigation(storage)).toBe('home')
    expect(() => saveDailyNavigation(storage, 'projects')).not.toThrow()
  })
})
