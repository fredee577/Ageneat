import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiKeyDetail } from './api-key-detail'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
it('展示服务信息、掩码与备注，展示模型获取入口', () => {
  const html = renderToStaticMarkup(<ApiKeyDetail entry={{ recordId: 'one', displayName: 'Work', providerId: 'deepseek', serviceId: 'deepseek-payg', maskedValue: 'sk-a••••1234', note: 'Work key', usages: [] }} />)
  expect(html).toContain('DeepSeek')
  expect(html).toContain('api-provider-brand')
  expect(html).toContain('>www.deepseek.com</span><img')
  expect(html).toContain('>platform.deepseek.com</span><img')
  expect(html).toContain('title="https://platform.deepseek.com/api_keys"')
  expect(html).toContain('Work key')
  expect(html).toContain('apiKeyImport.name')
  expect(html).toContain('Work</span>')
  expect(html).toContain('sk-a••••1234')
  expect(html).toContain('apiKeyLibrary.modelList')
  expect(html).toContain('apiKeyImport.fetchModels')
  expect(html).not.toContain('apiKeyLibrary.noUsage')
  expect(html).not.toContain('apiKeyImport.capabilities')
  expect(html).not.toContain('api-key-toggle')
  expect(html).not.toContain('<input')
})
