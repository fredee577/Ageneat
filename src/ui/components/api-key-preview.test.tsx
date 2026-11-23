import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../i18n'
import { ApiKeyPreview, ApiKeyPreviewCard } from './api-key-preview'

const apiKey = { recordId: 'demo', displayName: 'Daily key', providerId: 'deepseek', serviceId: 'deepseek-payg', maskedValue: 'sk-a••••1234', note: 'Daily use', usages: [] }

it('API key 卡片复用类型颜色及掩码组件，展示时不读取明文', () => {
  const readValue = vi.fn(async () => ({ ok: true as const, value: 'secret-test-value' }))
  const html = renderToStaticMarkup(<ApiKeyPreviewCard apiKey={apiKey} readValue={readValue} />)
  expect(html).toContain('resource-preview-card__type--apiKey')
  expect(html).toContain('DeepSeek')
  expect(html).toContain('Daily use')
  expect(html).toContain('api-key-dots')
  expect(html).toContain('api-key-toggle')
  expect(html).not.toContain('secret-test-value')
  expect(readValue).not.toHaveBeenCalled()
})

it('预览入口只显示资源名，缺少 Note 时不展示空行', () => {
  const html = renderToStaticMarkup(<ApiKeyPreview apiKey={apiKey} />)
  expect(html).toContain('Daily key')
  expect(html).not.toContain('api-key-dots')
  const card = renderToStaticMarkup(<ApiKeyPreviewCard apiKey={{ ...apiKey, note: '' }} />)
  expect(card).not.toContain('<dt>Note</dt>')
})
