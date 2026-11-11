import { expect, it } from 'vitest'
import i18n from './index'
import { enUs } from './en-us'
import { zhCn } from './zh-cn'

function flattenMessages(messages: object, prefix = ''): Record<string, string> {
  return Object.fromEntries(Object.entries(messages).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'string'
      ? [[path, value]]
      : Object.entries(flattenMessages(value, path))
  }))
}

it('中文覆盖全部词条，并保留动态参数与富文本标记', () => {
  const english = flattenMessages(enUs)
  const chinese = flattenMessages(zhCn)
  expect(Object.keys(chinese).sort()).toEqual(Object.keys(english).sort())
  for (const [key, original] of Object.entries(english)) {
    const translated = chinese[key]
    expect(translated.trim(), key).not.toBe('')
    expect(translated.match(/\{\{.*?\}\}/g)?.sort() ?? [], key)
      .toEqual(original.match(/\{\{.*?\}\}/g)?.sort() ?? [])
    expect(translated.match(/<\/?(?:strong|em|code|a)>/g) ?? [], key)
      .toEqual(original.match(/<\/?(?:strong|em|code|a)>/g) ?? [])
  }
})

it('切换语言后显示对应文案并插入动态参数', async () => {
  try {
    await i18n.changeLanguage('zh-CN')
    expect(i18n.t('settingsPage.title')).toBe('设置')
    expect(i18n.t('settingsPage.saved')).toBe('已保存')
    expect(i18n.t('navigation.projects')).toBe('项目配置')
    expect(i18n.t('session.untitled')).toBe('未命名会话')
    expect(i18n.t('session.userMessageCount', { count: 3 })).toBe('3 条用户消息')
    expect(i18n.t('projectWrite.errors.fileChanged', { path: '/project/config.json' }))
      .toBe('文件被外部修改，请解决冲突后继续：/project/config.json')
    await i18n.changeLanguage('en-US')
    expect(i18n.t('settingsPage.title')).toBe('Settings')
    expect(i18n.t('session.untitled')).toBe('Untitled session')
  } finally {
    await i18n.changeLanguage('en-US')
  }
})
