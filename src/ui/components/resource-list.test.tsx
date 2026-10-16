import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ResourceList } from './resource-list'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it('选择器书签与添加按钮并列且互不嵌套，支持已选和禁用状态', () => {
  const markup = renderToStaticMarkup(<ResourceList title="Choose Resource" categories={[]} activeCategory="skill" onCategoryChange={() => {}} items={[{ id: 'skill/demo', label: 'Demo' }]} selectedIds={new Set(['skill/demo'])} onToggleItem={() => {}} pinnedIds={new Set(['skill/demo'])} onTogglePin={() => {}} pinDisabled tags={[]} activeTag="" onTagChange={() => {}} query="" onQueryChange={() => {}} emptyMessage="Empty" />)
  expect(markup).toContain('resource-list__item is-selected')
  expect(markup).toMatch(/<\/button><span class="resource-list__bookmark"><button/)
  expect(markup).toContain('Unpin Demo')
  expect(markup).toContain('bookmark-button is-pinned')
  expect(markup).toContain('disabled=""')
})
