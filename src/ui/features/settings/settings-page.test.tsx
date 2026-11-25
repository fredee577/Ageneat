import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { SettingsPage } from './settings-page'
import { defaultPreferences } from '../../../contracts/preferences'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it('两档高亮分别在深浅背景中预览同一预设', () => {
  const html = renderToStaticMarkup(<SettingsPage preferences={{ ...defaultPreferences, projectHighlightStyles: { highlight1: 'rainbow', highlight2: 'shimmer' } }} error={false} onRetry={() => {}} onSave={vi.fn()} />)
  expect(html.match(/settings-highlight-preview is-dark/g)).toHaveLength(2)
  expect(html.match(/settings-highlight-preview is-light/g)).toHaveLength(2)
  expect(html.match(/class="project-highlight--rainbow"/g)).toHaveLength(2)
  expect(html.match(/class="project-highlight--shimmer"/g)).toHaveLength(2)
  expect(html).toContain('settings-project')
  expect(html.match(/settingsPage.highlightTitle/g)).toHaveLength(1)
  expect(html.match(/class="settings-highlight-control"/g)).toHaveLength(2)
})

it('项目自动入库使用 Switch，默认开启', () => {
  const html = renderToStaticMarkup(<SettingsPage preferences={defaultPreferences} error={false} onRetry={() => {}} onSave={vi.fn()} />)
  expect(defaultPreferences.autoImportProjectResources).toBe(true)
  expect(html).toContain('settingsPage.autoImportResources')
  expect(html).toContain('role="switch"')
  expect(html).toContain('aria-checked="true"')
})

it.each(['source', 'rendered'] as const)('设置展示已保存的 Markdown 预览模式：%s', markdownPreviewMode => {
  const html = renderToStaticMarkup(<SettingsPage preferences={{ ...defaultPreferences, markdownPreviewMode }} error={false} onRetry={() => {}} onSave={vi.fn()} />)
  expect(html).toContain('settingsPage.markdownPreviewMode')
  expect(html).toContain(markdownPreviewMode === 'source' ? 'settingsPage.markdownSource' : 'settingsPage.markdownRendered')
  expect(defaultPreferences.markdownPreviewMode).toBe('source')
})

it('Auto relink 独立展示且默认关闭', () => {
  const html = renderToStaticMarkup(<SettingsPage preferences={defaultPreferences} error={false} onRetry={() => {}} onSave={vi.fn()} />)
  expect(defaultPreferences.autoRelinkSkills).toBe(false)
  expect(html).toContain('settingsPage.autoRelinkSkillsHint')
  expect(html).toMatch(/aria-label="settingsPage.autoRelinkSkills"/)
})

 it.each([false, true])('系统字体开关反映已保存的选择：%s', useSystemFont => {
  const html = renderToStaticMarkup(<SettingsPage preferences={{ ...defaultPreferences, useSystemFont }} error={false} onRetry={() => {}} onSave={vi.fn()} />)
  expect(defaultPreferences.useSystemFont).toBe(false)
  const toggle = html.match(/<button[^>]*aria-label="settingsPage.useSystemFont"[^>]*>/)?.[0]
  expect(toggle).toContain(`aria-checked="${useSystemFont}"`)
})
