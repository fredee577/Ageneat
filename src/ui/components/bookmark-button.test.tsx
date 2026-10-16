import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { BookmarkButton } from './bookmark-button'
import { ListContainer } from './list-container'

it('置顶使用独立按钮，不嵌套在资源选择按钮中', () => {
  const select = vi.fn()
  const pin = vi.fn()
  const button = <BookmarkButton name="Demo" pinned onClick={pin} />
  const markup = renderToStaticMarkup(<ListContainer label="Resources" activeId="demo" onSelect={select} items={[{ id: 'demo', label: 'Demo', action: button }]} />)
  expect(markup).toContain('Unpin Demo')
  expect(markup).toContain('is-pinned')
  expect(markup).toMatch(/<\/button><span class="list-container__action"><button/)
  BookmarkButton({ name: 'Demo', pinned: true, onClick: pin }).props.onClick()
  expect(pin).toHaveBeenCalledOnce()
  expect(select).not.toHaveBeenCalled()
  expect(renderToStaticMarkup(<BookmarkButton name="Demo" pinned={false} disabled onClick={pin} />)).toContain('disabled=""')
})
