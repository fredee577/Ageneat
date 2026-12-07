import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ModelList } from './model-list'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
it('按发布日期倒序，缺失日期置后，同日期自然排序且不修改输入', () => {
  const ids = ['unknown-10', 'gpt-5', 'gpt-5.2', 'unknown-2', 'gpt-5-mini']
  const models = ids.map(id => ({ id, name: id }))
  const html = renderToStaticMarkup(<ModelList serviceId="openai-payg" models={models} />)
  const expected = ['gpt-5.2', 'gpt-5', 'gpt-5-mini', 'unknown-2', 'unknown-10']
  const positions = expected.map(id => html.indexOf(`>${id}<`))
  expect(positions.every(position => position >= 0)).toBe(true)
  expect(positions).toEqual([...positions].sort((a, b) => a - b))
  expect(models.map(model => model.id)).toEqual(ids)
})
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
it('目录补全最大输出，不展示未接入能力', () => {
  const html = renderToStaticMarkup(<ModelList serviceId="kimi-payg-china" models={[{ id: 'kimi-k2.6', name: '' }]} />)
  expect(html).toContain('modelInfo.contextWindow')
  expect(html).toContain('modelInfo.maxOutputTokens')
  expect(html).not.toContain('modelInfo.features.jsonSchemaOutput')
})

it('实时模型资料直接展示，输入上限不冒充上下文，缺失资料不产生空详情', () => {
  const html = renderToStaticMarkup(<ModelList serviceId="google-payg" models={[{ id: 'gemini-current', name: 'Gemini', metadata: { maxInputTokens: 1234, reasoning: true } }]} />)
  expect(html).toContain('1,234 tokens')
  expect(html).toContain('modelInfo.maxInputTokens')
  expect(html).not.toContain('modelInfo.contextWindow')
  const basic = renderToStaticMarkup(<ModelList serviceId="openai-payg" models={[{ id: 'gpt-current', name: 'gpt-current', metadata: { ownedBy: 'openai' } }]} />)
  expect(basic).not.toContain('<details')
})

it('部分实时字段不再遮蔽同型号的内置资料', () => {
  const html = renderToStaticMarkup(<ModelList serviceId="deepseek-payg" models={[{ id: 'deepseek-flash', name: '', metadata: { inputModalities: ['text'], contextWindow: 12345 } }]} />)
  expect(html).toContain('12,345 tokens')
  expect(html).not.toContain('1,048,576 tokens')
  expect(html).toContain('393,216 tokens')
  expect(html).toContain('modelInfo.features.toolCalling')
  expect(html).toContain('modelInfo.output')
  expect(html).not.toContain('modelInfo.modalities.image')
})
