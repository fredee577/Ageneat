import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelList } from './model-list'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
it('只显示返回型号，未知型号保留 ID', () => {
  const html = renderToStaticMarkup(<ModelList serviceId="deepseek-payg" models={[{ id: 'custom-model', name: 'Friendly name' }]} />)
  expect(html).toContain('custom-model')
  expect(html).not.toContain('Friendly name')
  expect(html).not.toContain('<details')
  expect(html).not.toContain('deepseek-flash')
})
it('已知型号默认收起，能力不混入协议及 JSON 输出信息', () => {
  const html = renderToStaticMarkup(<ModelList serviceId="deepseek-payg" models={[{ id: 'deepseek-v4-pro', name: '' }]} />)
  expect(html).toContain('<details>')
  expect(html).not.toContain('<details open')
  expect(html).toContain('modelInfo.features.toolCalling')
  expect(html).not.toContain('modelInfo.features.jsonOutput')
  expect(html).not.toContain('modelInfo.features.jsonSchemaOutput')
  expect(html).not.toContain('modelInfo.protocols')
  expect(html).not.toContain('modelInfo.modalities.image')
})
it('未填写参数和能力不展示', () => {
  const html = renderToStaticMarkup(<ModelList serviceId="kimi-payg-china" models={[{ id: 'kimi-k2.6', name: '' }]} />)
  expect(html).toContain('modelInfo.contextWindow')
  expect(html).not.toContain('modelInfo.maxOutputTokens')
  expect(html).not.toContain('modelInfo.features.jsonSchemaOutput')
})
