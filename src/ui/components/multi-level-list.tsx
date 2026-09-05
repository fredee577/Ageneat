import { useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

interface TreeItem {
  id: string
  label: string
  count?: number
  children?: TreeItem[]
}

interface TreeRowProps {
  item: TreeItem
  depth: number
  expandedItems: Set<string>
  onToggle: (id: string) => void
  selectedItem: string
  onSelect: (id: string) => void
}

function TreeRow({ item, depth, expandedItems, onToggle, selectedItem, onSelect }: TreeRowProps) {
  const hasChildren = Boolean(item.children?.length)
  const expanded = expandedItems.has(item.id)

  return (
    <>
      <button
        className={`tree-row ${selectedItem === item.id ? 'is-selected' : ''}`}
        onClick={() => onSelect(item.id)}
        style={{ '--depth': depth } as CSSProperties}
        type="button"
      >
        <span
          aria-hidden="true"
          className={`tree-disclosure ${hasChildren ? '' : 'is-placeholder'} ${expanded ? 'is-open' : ''}`}
          onClick={(event) => {
            if (!hasChildren) return
            event.stopPropagation()
            onToggle(item.id)
          }}
        >
          ›
        </span>
        <span>{item.label}</span>
        {item.count ? <span className="tree-count">{item.count}</span> : null}
      </button>
      {hasChildren && expanded
        ? item.children?.map((child) => (
            <TreeRow
              depth={depth + 1}
              expandedItems={expandedItems}
              item={child}
              key={child.id}
              onSelect={onSelect}
              onToggle={onToggle}
              selectedItem={selectedItem}
            />
          ))
        : null}
    </>
  )
}

export function MultiLevelList() {
  const { t } = useTranslation()
  const [expandedItems, setExpandedItems] = useState(new Set(['skill', 'skill-engineering']))
  const [selectedItem, setSelectedItem] = useState('skill-frontend')
  const libraryItems: TreeItem[] = [
    {
      id: 'instruction',
      label: t('tree.instruction'),
      count: 12,
      children: [
        { id: 'instruction-writing', label: t('tree.instructionWriting') },
        { id: 'instruction-code-review', label: t('tree.instructionCodeReview') },
      ],
    },
    {
      id: 'skill',
      label: t('tree.skills'),
      count: 8,
      children: [
        { id: 'skill-design', label: t('tree.skillProductDesign') },
        {
          id: 'skill-engineering',
          label: t('tree.skillEngineering'),
          children: [
            { id: 'skill-frontend', label: t('tree.skillFrontend') },
            { id: 'skill-backend', label: t('tree.skillBackend') },
          ],
        },
      ],
    },
    { id: 'plugin', label: t('tree.plugin'), count: 5 },
    { id: 'mcp', label: t('tree.mcp'), count: 4 },
  ]

  const toggleItem = (id: string) => {
    setExpandedItems((current) => {
      const next = new Set(current)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  return (
    <div className="tree-example" aria-label={t('tree.ariaLabel')}>
      <div className="tree-toolbar">
        <span>{t('tree.label')}</span>
        <button type="button">＋ {t('tree.create')}</button>
      </div>
      <div className="tree-list">
        {libraryItems.map((item) => (
          <TreeRow
            depth={0}
            expandedItems={expandedItems}
            item={item}
            key={item.id}
            onSelect={setSelectedItem}
            onToggle={toggleItem}
            selectedItem={selectedItem}
          />
        ))}
      </div>
    </div>
  )
}
