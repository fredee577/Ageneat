const relativeUnits = { day: 86_400, hour: 3_600, minute: 60, second: 1 } as const

export function formatNumber(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value)
}

export function formatRelativeTime(value: number | undefined, locale: string, now = Date.now()): string {
  if (!value || !Number.isFinite(value)) return '-'
  const elapsed = Math.max(0, now - value) / 1000
  const unit = elapsed >= relativeUnits.day ? 'day' : elapsed >= relativeUnits.hour ? 'hour' : elapsed >= relativeUnits.minute ? 'minute' : 'second'
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.floor(elapsed / relativeUnits[unit]), unit)
}
