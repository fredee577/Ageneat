export const supportedLocales = ['en-US', 'zh-CN'] as const

export type Locale = (typeof supportedLocales)[number]

export type Theme = 'light'

export interface AppSettings {
  locale: Locale
  theme: Theme
}

export const defaultSettings: AppSettings = {
  locale: 'en-US',
  theme: 'light',
}

export function resolveSystemLocale(language: string): Locale {
  return /^zh(?:[-_]|$)/i.test(language) ? 'zh-CN' : 'en-US'
}
