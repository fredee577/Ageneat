import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiKeyValue } from './api-key-value'

it('掩码状态不渲染可编辑输入或明文，显示按钮不提交表单', () => {
  const value = 'sk-test-1234567890abcdef'
  const html = renderToStaticMarkup(<ApiKeyValue value={value} onValueChange={vi.fn()} inputProps={{ density: 'compact' }} />)
  expect(html).not.toContain(value)
  expect(html).not.toContain('<input')
  expect(html).toContain('aria-readonly="true"')
  expect(html).toContain('is-masked')
  expect(html).toContain('sk-t')
  expect(html).toContain('cdef</span>')
  expect(html).toContain('type="button"')

})

it('空密钥仍可输入', () => {
  const html = renderToStaticMarkup(<ApiKeyValue value="" onValueChange={vi.fn()} />)
  expect(html).toContain('<input')
  expect(html).not.toContain('readonly=""')
})

it('按需读取模式初始只展示掩码和显隐复制按钮，不读取明文', () => {
  const loadValue = vi.fn()
  const html = renderToStaticMarkup(<ApiKeyValue maskedValue="sk-a••••1234" value={null} loadValue={loadValue} />)
  expect(loadValue).not.toHaveBeenCalled()
  expect(html).toContain('api-key-copy')
  expect(html).toContain('api-key-toggle')
  expect(html).toContain('api-key-dots')
})
