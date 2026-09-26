import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ListContainer } from './list-container'
import { Input } from './form-controls'

const checkIcon = new URL('../../../asset/check.svg', import.meta.url).href
const plusIcon = new URL('../../../asset/plus.svg', import.meta.url).href

export interface ResourceListCategory { id: string; label: string }
export interface ResourceListItem { id: string; label: string; description?: string; icon?: string; disabled?: boolean }

interface ResourceListProps {
  title: string
  subtitle?: ReactNode
  categories: readonly ResourceListCategory[]
  activeCategory: string | null
  onCategoryChange: (id: string | null) => void
  items: readonly ResourceListItem[]
  selectedIds: ReadonlySet<string>
  onToggleItem: (id: string) => void
  tags: readonly string[]
  activeTag: string
  onTagChange: (tag: string) => void
  query: string
  onQueryChange: (query: string) => void
  status?: ReactNode
  loading?: boolean
  emptyMessage: string
}

export function ResourceList({ title, subtitle, categories, activeCategory, onCategoryChange, items, selectedIds, onToggleItem, tags, activeTag, onTagChange, query, onQueryChange, status, loading, emptyMessage }: ResourceListProps) {
  const { t } = useTranslation()
  const listId = useId()
  return <section className="resource-list" aria-label={title}>
    <header className="resource-list__header"><h2>{title}</h2><span>{subtitle}</span></header>
    <div className="resource-list__body">
      <ListContainer className="resource-list__categories" label={t('resourceList.categories')} items={categories}
        activeId={activeCategory} onSelect={onCategoryChange} collapsible controlsId={listId} />
      <div className="resource-list__detail" id={listId} aria-busy={loading}>
        {activeCategory !== null ? <>
          <div className="resource-list__tags" aria-label={t('resourceList.tags')}>
            {['', ...tags].map((tag) => <button type="button" key={tag} aria-pressed={activeTag === tag}
              className={`resource-list__tag${activeTag === tag ? ' is-active' : ''}`} onClick={() => onTagChange(tag)}>{tag || t('resourceList.allTags')}</button>)}
          </div>
          <div className="resource-list__search"><Input type="search" value={query} onChange={(event) => onQueryChange(event.target.value)} aria-label={t('resourceList.search')} placeholder={t('resourceList.search')} /></div>
          <div className="resource-list__items">
            {status}
            {!loading && items.map((item) => <button type="button" key={item.id} disabled={item.disabled}
              aria-pressed={selectedIds.has(item.id)} title={item.description || item.label}
              className={`resource-list__item${selectedIds.has(item.id) ? ' is-selected' : ''}`} onClick={() => onToggleItem(item.id)}>
              {item.icon && <img className="resource-list__item-icon" alt="" src={item.icon} />}<span className="resource-list__item-label">{item.label}</span><span aria-hidden="true" className="resource-list__item-action" style={{ maskImage: `url(${JSON.stringify(selectedIds.has(item.id) ? checkIcon : plusIcon)})`, WebkitMaskImage: `url(${JSON.stringify(selectedIds.has(item.id) ? checkIcon : plusIcon)})` }} />
            </button>)}
            {!loading && !status && items.length === 0 && <p className="resource-list__message" role="status">{emptyMessage}</p>}
          </div>
        </> : <p className="resource-list__message">{t('resourceList.chooseCategory')}</p>}
      </div>
    </div>
  </section>
}
