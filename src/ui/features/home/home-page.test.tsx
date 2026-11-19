import { expect, it } from 'vitest'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { HomePage } from './home-page'
import { enUs } from '../../i18n/en-us'
import { zhCn } from '../../i18n/zh-cn'

it.each(['en-US', 'zh-CN'])('首页及富文本示例使用 %s 翻译', async language => {
  const i18n = createInstance()
  await i18n.init({ lng: language, fallbackLng: 'en-US', resources: { 'en-US': { translation: enUs }, 'zh-CN': { translation: zhCn } }, interpolation: { escapeValue: false } })
  const html = renderToStaticMarkup(<I18nextProvider i18n={i18n}><HomePage onProjects={() => {}} agentConfig={{ schemaVersion: 1, agents: {} }} onNewProject={() => {}} onLibrary={() => {}} onAgents={() => {}} /></I18nextProvider>)
  expect(html).not.toContain('homePage.')
  const labels = language === 'en-US' ? enUs : zhCn
  expect(html).toContain(labels.homePage.myProjects)
  expect(html).toContain(labels.homePage.myAgents)
  expect(html).toContain(labels.libraryPage.pluginsScan)
  expect(html.indexOf(labels.homePage.newProject)).toBeLessThan(html.indexOf(labels.homePage.myProjects))
  expect(html.indexOf(labels.homePage.myProjects)).toBeLessThan(html.indexOf(labels.homePage.resourceLibrary))
  if (language === 'en-US') {
    expect(html).toContain(enUs.homePage.ageneatGuide)
    expect(html).toContain('<strong>bold text</strong> for emphasis')
    expect(html).not.toMatch(/[\u4e00-\u9fff]/)
  } else {
    expect(html).toContain('Ageneat 指南')
    expect(html).toContain('<strong>加粗文字</strong>突出重点')
  }
  expect(Object.keys(enUs.homePage)).toEqual(expect.arrayContaining(Object.keys(zhCn.homePage)))
  const messages = language === 'zh-CN' ? zhCn : enUs
  expect(html).toContain(messages.homePage.scopeTable.location)
  expect(html).toContain(messages.homePage.scopeTable.projectSessions)
  expect(html).toContain('<code>.ageneat/&lt;agentId&gt;/project-lock.json</code>')
  expect(html).toContain('<code>notInLibrary</code>')
})
