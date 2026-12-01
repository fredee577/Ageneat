import type { NavigationItem } from '../../components/app-navigation'

const storageKey = 'ageneat.dailyNavigation'
const pages: readonly NavigationItem[] = ['home', 'projects', 'agents', 'library', 'setting']
type NavigationStorage = Pick<Storage, 'getItem' | 'setItem'>

function localDate(date: Date): string {
  // 按本机自然日判断，不使用 UTC 或滚动 24 小时。 / Use local calendar days, not UTC or rolling 24 hours.
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
}

export function readDailyNavigation(storage: NavigationStorage, now = new Date()): NavigationItem {
  try {
    const saved: unknown = JSON.parse(storage.getItem(storageKey) ?? 'null')
    if (!saved || typeof saved !== 'object' || !('date' in saved) || !('page' in saved)) return 'home'
    return saved.date === localDate(now) && pages.includes(saved.page as NavigationItem)
      ? saved.page as NavigationItem : 'home'
  } catch {
    return 'home'
  }
}

export function saveDailyNavigation(storage: NavigationStorage, page: NavigationItem, now = new Date()): void {
  try {
    storage.setItem(storageKey, JSON.stringify({ date: localDate(now), page }))
  } catch {
    // 页面记忆失败不影响导航。 / Navigation remains available when persistence fails.
  }
}
