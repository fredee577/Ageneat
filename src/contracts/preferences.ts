import type { Locale } from '../domain/settings'
export type ProjectHighlightStyle = 'bold' | 'green' | 'red' | 'rainbow' | 'shimmer' | 'gradient' | 'blink'
export type ProjectTimeRange = 'all' | 'oneMonth' | 'threeMonths' | 'sixMonths' | 'oneYear'
export interface Preferences {
  locale: Locale
  cliVersionFrequency: 'daily' | 'weekly' | 'never'
  terminalId: 'system'
  skillWriteMode: 'copy' | 'symlink'
  autoImportProjectResources: boolean
  // 默认关闭，仅登记匹配资源，不修改原生文件。 / Off by default; register matching resources without native writes.
  autoManageProjectResources: boolean
  /** 默认关闭，仅控制 Overview；编辑器保持检测。 / Off by default; editors always retain checks. */
  showModifiedStatusInOverview: boolean
  projectTimeRange: ProjectTimeRange
  // 两档共用的列表文字样式预设。 / Shared list text presets for both highlight levels.
  projectHighlightStyles: { highlight1: ProjectHighlightStyle; highlight2: ProjectHighlightStyle }
}
export const defaultPreferences: Preferences = { locale: 'en-US', cliVersionFrequency: 'daily', terminalId: 'system', skillWriteMode: 'symlink', projectTimeRange: 'all', autoImportProjectResources: true, autoManageProjectResources: false, showModifiedStatusInOverview: false, projectHighlightStyles: { highlight1: 'rainbow', highlight2: 'shimmer' } }
