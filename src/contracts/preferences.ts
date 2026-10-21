import type { Locale } from '../domain/settings'
export type ProjectHighlightStyle = 'bold' | 'green' | 'red' | 'rainbow' | 'shimmer' | 'gradient' | 'blink'
export type ProjectTimeRange = 'all' | 'oneMonth' | 'threeMonths' | 'sixMonths' | 'oneYear'
export interface Preferences {
  locale: Locale
  cliVersionFrequency: 'daily' | 'weekly' | 'never'
  terminalId: 'system'
  skillWriteMode: 'copy' | 'symlink'
  autoImportProjectResources: boolean
  projectTimeRange: ProjectTimeRange
  // 两档共用的列表文字样式预设。 / Shared list text presets for both highlight levels.
  projectHighlightStyles: { highlight1: ProjectHighlightStyle; highlight2: ProjectHighlightStyle }
}
export const defaultPreferences: Preferences = { locale: 'en-US', cliVersionFrequency: 'daily', terminalId: 'system', skillWriteMode: 'symlink', projectTimeRange: 'all', autoImportProjectResources: true, projectHighlightStyles: { highlight1: 'rainbow', highlight2: 'shimmer' } }
