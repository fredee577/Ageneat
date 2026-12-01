import { expect, it } from 'vitest'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import resourcePolicy from '../../../app/resource-policy.json'
import { HomePage } from './home-page'
import { enUs } from '../../i18n/en-us'
import { zhCn } from '../../i18n/zh-cn'

it.each(['en-US', 'zh-CN'])('首页指南使用 %s 翻译', async language => {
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
    expect(html).not.toMatch(/[\u4e00-\u9fff]/)
  } else {
    expect(html).toContain('Ageneat 指南')
  }
  expect(Object.keys(enUs.homePage)).toEqual(expect.arrayContaining(Object.keys(zhCn.homePage)))
  const messages = language === 'zh-CN' ? zhCn : enUs
  expect(html).toContain(messages.homePage.guideScope.session.method)
  expect(html).toContain(messages.homePage.guideScope.project.effect)
  for (const id of ['core', 'scope', 'capabilities', 'resource-status', 'records']) {
    expect(html).toContain(`id="guide-${id}"`)
  }
  expect(html).toContain(messages.homePage.core.title)
  expect(html).toContain(messages.homePage.core.tagline)
  expect(html.match(/class="guide-project-example"/g)).toHaveLength(3)
  expect(html).toContain(messages.homePage.core.examples.development)
  expect(html).toContain(messages.homePage.core.examples.writing)
  expect(html).toContain(messages.homePage.core.examples.reading)
  expect(html.indexOf(messages.homePage.core.preset.body)).toBeLessThan(html.indexOf('class="guide-project-examples"'))
  expect(html).toContain(messages.homePage.readonlyResources.title)
  expect(html).toContain('<code>~/.ageneat/agents/&lt;agentId&gt;/agent-lock.json</code>')
  expect(html).toContain('<code>&lt;project&gt;/.ageneat/&lt;agentId&gt;/project-lock.json</code>')
  expect(html).toContain('<code>~/.ageneat/library/</code>')
  expect(html).not.toContain('library/registry.json')
  expect(html).toContain('2026-11-30')
  for (const rule of resourcePolicy.topRules.filter(rule => rule.access === 'readOnly')) {
    expect(html).toContain(`<code>${rule.resourceId.slice(rule.resourceId.indexOf(':') + 1)}</code>`)
  }
  expect(html).toContain('✕')
  expect(html).toContain('✓')
  expect(html).not.toContain('guide-styles')
  expect(html).not.toContain(labels.homePage.styleReference)
  expect(html).not.toContain('guide-management')
  expect(html).not.toContain('guide-manage-config')
  expect(html).toContain('<code>notInLibrary</code>')
})
