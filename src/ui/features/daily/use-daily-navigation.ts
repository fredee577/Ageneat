import { useEffect, useState } from 'react'
import type { NavigationItem } from '../../components/app-navigation'
import { readDailyNavigation, saveDailyNavigation } from './daily-navigation-state'

export function useDailyNavigation() {
  const [activeItem, setActiveItem] = useState<NavigationItem>(() => {
    try { return readDailyNavigation(window.localStorage) } catch { return 'home' }
  })

  useEffect(() => {
    const save = () => {
      try { saveDailyNavigation(window.localStorage, activeItem) } catch { /* 存储不可用时仍可使用页面。 / Keep navigation usable without storage. */ }
    }
    save()
    // 跨夜停留也更新日期；仅启动时决定恢复，不打断当前页面。 / Refresh overnight dates without redirecting the open page.
    const timer = window.setInterval(save, 60_000)
    window.addEventListener('pagehide', save)
    window.addEventListener('beforeunload', save)
    window.addEventListener('focus', save)
    document.addEventListener('visibilitychange', save)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', save)
      window.removeEventListener('beforeunload', save)
      window.removeEventListener('focus', save)
      document.removeEventListener('visibilitychange', save)
    }
  }, [activeItem])

  return [activeItem, setActiveItem] as const
}
