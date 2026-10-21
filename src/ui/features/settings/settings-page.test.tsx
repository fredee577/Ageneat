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
