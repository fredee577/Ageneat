import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Tag, TagAddButton } from './tag'

it('只读标签不生成按钮，可选标签公开选中和禁用状态', () => {
  expect(renderToStaticMarkup(<Tag label="doc" />)).not.toContain('<button')
  const html = renderToStaticMarkup(<Tag label="doc" selected disabled onClick={vi.fn()} />)
  expect(html).toContain('aria-pressed="true"')
  expect(html).toContain('disabled=""')
})

it('删除按钮独立命名，无嵌套按钮；新增按钮可键盘访问', () => {
  const html = renderToStaticMarkup(<Tag label="doc" selected onRemove={vi.fn()} removeLabel="Remove doc" />)
  expect(html.match(/<button/g)).toHaveLength(1)
  expect(html).toContain('aria-label="Remove doc"')
  expect(renderToStaticMarkup(<TagAddButton label="Add tag" onClick={vi.fn()} />)).toContain('aria-label="Add tag"')
})
