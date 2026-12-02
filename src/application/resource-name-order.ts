const names = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

// 仅用于资源浏览，配置中的模块顺序由用户控制。 / Browse order only; configured module order remains user-controlled.
export function compareResourceNames(a: { name: string; id: string }, b: { name: string; id: string }): number {
  return names.compare(a.name, b.name) || a.id.localeCompare(b.id)
}
