import type { Locale } from '../domain/settings'
export interface Preferences {
  locale: Locale
  cliVersionFrequency: 'daily' | 'weekly' | 'never'
  terminalId: 'system'
  skillWriteMode: 'copy' | 'symlink'
}
export const defaultPreferences: Preferences = { locale: 'en-US', cliVersionFrequency: 'daily', terminalId: 'system', skillWriteMode: 'copy' }
