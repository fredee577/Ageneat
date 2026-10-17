import { expect, it } from 'vitest'
import i18n from './index'
it('切换简体中文并让未翻译的页面回退英文', async () => {
  await i18n.changeLanguage('zh-CN')
  expect(i18n.t('settingsPage.title')).toBe('设置')
  expect(i18n.t('settingsPage.saved')).toBe('已保存')
  expect(i18n.t('navigation.projects')).toBe('项目配置')
  expect(i18n.t('session.untitled')).toBe('Untitled session')
  await i18n.changeLanguage('en-US')
  expect(i18n.t('settingsPage.title')).toBe('Settings')
})
