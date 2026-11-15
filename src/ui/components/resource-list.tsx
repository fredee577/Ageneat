import { EditResourcePreview } from './resource-preview-card'
import { BookmarkButton } from './bookmark-button'
import { Tag } from './tag'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ListContainer } from './list-container'
import { SearchInput } from './form-controls'

const checkIcon = new URL('../../../asset/check.svg', import.meta.url).href
const plusIcon = new URL('../../../asset/plus.svg', import.meta.url).href

export interface ResourceListCategory { id: string; label: string }
export interface ResourceListItem { preview?: import('../../contracts/resource-preview').ResourcePreviewItem; id: string; label: string; description?: string; icon?: string; disabled?: boolean }

interface ResourceListProps {
  displayOnly?: boolean
  pinnedIds?: ReadonlySet<string>
  onTogglePin?: (id: string) => void
  pinDisabled?: boolean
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

export function ResourceList({ displayOnly = false, pinnedIds, onTogglePin, pinDisabled = false, title, subtitle, categories, activeCategory, onCategoryChange, items, selectedIds, onToggleItem, tags, activeTag, onTagChange, query, onQueryChange, status, loading, emptyMessage }: ResourceListProps) {
  const { t } = useTranslation()
  const listId = useId()
  return <section className="resource-list" aria-label={title}>
    <header className="resource-list__header"><h2>{title}</h2><span>{subtitle}</span></header>
    <div className="resource-list__body">
      <ListContainer className="resource-list__categories" label={t('resourceList.categories')} items={categories}
        activeId={activeCategory} onSelect={onCategoryChange} collapsible controlsId={listId} />
      <div className="resource-list__detail" id={listId} aria-busy={loading}>
        {activeCategory !== null ? <>
          <div data-custom-scrollbar className="resource-list__tags" aria-label={t('resourceList.tags')}>
            {['', ...tags].map((tag) => <Tag key={tag} size="small" selected={activeTag === tag} onClick={() => onTagChange(tag)} label={tag || t('resourceList.allTags')} />)}
          </div>
          <div className="resource-list__search"><SearchInput value={query} onChange={(event) => onQueryChange(event.target.value)} aria-label={t('resourceList.search')} placeholder={t('resourceList.search')} /></div>
          <div data-custom-scrollbar className="resource-list__items">
            {status}
            {!loading && items.map((item) => <div key={item.id} className={`resource-list__row${onTogglePin ? ' has-bookmark' : ''}`}>{displayOnly ? <div className="resource-list__item resource-list__item--display" title={item.description || item.label}>{item.icon && <img className="resource-list__item-icon" alt="" src={item.icon} />}<span className="resource-list__item-label">{item.label}</span></div> : <button type="button" disabled={item.disabled}
              aria-pressed={selectedIds.has(item.id)} title={item.preview ? undefined : item.description || item.label}
              className={`resource-list__item${selectedIds.has(item.id) ? ' is-selected' : ''}`} onClick={() => onToggleItem(item.id)}>
              {item.icon && <img className="resource-list__item-icon" alt="" src={item.icon} />}<span className="resource-list__item-label">{item.preview ? <EditResourcePreview item={item.preview}>{item.label}</EditResourcePreview> : item.label}</span><span aria-hidden="true" className="resource-list__item-action" style={{ maskImage: `url(${JSON.stringify(selectedIds.has(item.id) ? checkIcon : plusIcon)})`, WebkitMaskImage: `url(${JSON.stringify(selectedIds.has(item.id) ? checkIcon : plusIcon)})` }} />
            </button>}{onTogglePin && <span className="resource-list__bookmark"><BookmarkButton name={item.label} pinned={pinnedIds?.has(item.id) ?? false} disabled={pinDisabled} onClick={() => onTogglePin(item.id)} /></span>}</div>)}
            {!loading && !status && items.length === 0 && <p className="resource-list__message" role="status">{emptyMessage}</p>}
          </div>
        </> : <p className="resource-list__message">{t('resourceList.chooseCategory')}</p>}
      </div>
    </div>
  </section>
}


export function ResourceListNotice({ message }: { message: string }) {
  return <div className="resource-list__message resource-list__message--centered" role="status"><span className="resource-list__notice-icon" aria-hidden="true" /><p className="resource-list__notice-text">{message}</p></div>
}
