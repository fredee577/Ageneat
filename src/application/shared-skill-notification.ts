export function createSharedSkillNotification() {
  let count: number | null = null
  let unread = false
  return {
    get unread() { return unread },
    observe(next: number | null, viewed = false) {
      if (next === null) return unread
      if (count !== null && next > count && !viewed) unread = true
      count = next
      if (viewed) unread = false
      return unread
    },
    acknowledge() { unread = false },
  }
}

// 按服务实例保留本次运行的扫描基线，页面切换不重置。 / Keep the session baseline across page mounts for each service.
const notifications = new WeakMap<object, ReturnType<typeof createSharedSkillNotification>>()
export function sharedSkillNotification(owner: object) {
  let notification = notifications.get(owner)
  if (!notification) { notification = createSharedSkillNotification(); notifications.set(owner, notification) }
  return notification
}
