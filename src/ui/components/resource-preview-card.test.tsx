import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../i18n'
import { ResourcePreviewCard } from './resource-preview-card'
it('基础预览隐藏状态，Overview 展示状态和原始 MCP 配置', () => {
  const item = { name: 'demo', kind: 'mcp' as const, body: '{"TOKEN":"raw"}', status: [['Current status', 'Modified']] as Array<[string, string]> }
  const basic = renderToStaticMarkup(<ResourcePreviewCard item={item} />)
  expect(basic).not.toContain('Modified')
  expect(basic).toContain('raw')
  expect(renderToStaticMarkup(<ResourcePreviewCard item={item} showStatus />)).toContain('Modified')
})
it('读取失败仅显示卡片内错误，Plugin 无启用状态', () => {
  const html = renderToStaticMarkup(<ResourcePreviewCard item={{ name: 'plugin', kind: 'plugin' }} showStatus error="readFailed" />)
  expect(html).toContain('readFailed')
  expect(html).not.toContain('Enabled')
})
