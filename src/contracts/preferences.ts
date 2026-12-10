import type { Locale } from '../domain/settings'
export type ProjectHighlightStyle = 'bold' | 'green' | 'red' | 'rainbow' | 'shimmer' | 'gradient' | 'blink'
export type ProjectTimeRange = 'all' | 'oneMonth' | 'threeMonths' | 'sixMonths' | 'oneYear'
export interface Preferences {
  // 默认渲染预览，仅作用于卡片 Markdown。 / Default to rendered preview; affects card Markdown only.
  markdownPreviewMode: 'source' | 'rendered'
  // 默认保留内置字体；开启后使用系统界面字体。 / Keep bundled fonts by default; opt into system UI fonts.
  useSystemFont: boolean
  locale: Locale
  // 默认关闭命令启动探测；版本检查独立保留。 / Command probing is opt-in; version checks stay independent.
  cliCommandCheck: boolean
  cliVersionFrequency: 'daily' | 'weekly' | 'never'
  terminalId: 'system'
  skillWriteMode: 'copy' | 'symlink'
  autoImportProjectResources: boolean
  // 默认关闭，仅登记匹配资源，不修改原生文件。 / Off by default; register matching resources without native writes.
  autoManageProjectResources: boolean
  // 默认关闭，仅改指内容一致的单个 Skill 链接。 / Off by default; relink only identical individual Skills.
  autoRelinkSkills: boolean
  /** 默认开启，仅控制 Overview；编辑器保持检测。 / On by default; editors always retain checks. */
  showModifiedStatusInOverview: boolean
  projectTimeRange: ProjectTimeRange
  // 两档共用的列表文字样式预设。 / Shared list text presets for both highlight levels.
  projectHighlightStyles: { highlight1: ProjectHighlightStyle; highlight2: ProjectHighlightStyle }
}
export const defaultPreferences: Preferences = { cliCommandCheck: false, useSystemFont: false, markdownPreviewMode: 'rendered', locale: 'en-US', cliVersionFrequency: 'daily', terminalId: 'system', skillWriteMode: 'symlink', projectTimeRange: 'all', autoImportProjectResources: true, autoManageProjectResources: false, autoRelinkSkills: false, showModifiedStatusInOverview: true, projectHighlightStyles: { highlight1: 'rainbow', highlight2: 'shimmer' } }
