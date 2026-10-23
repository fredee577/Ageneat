import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

export interface FileTreeNode {
  name: string
  kind: 'file' | 'directory' | 'symlink'
  children: readonly FileTreeNode[]
}

const hiddenFiles = new Set(['.DS_Store', 'meta.json', 'resource-meta.json'])

export function prepareFileTree(nodes: readonly FileTreeNode[]): { nodes: FileTreeNode[]; count: number } {
  let count = 0
  const visible = nodes.filter(node => node.kind === 'directory' || !hiddenFiles.has(node.name)).map(node => {
    if (node.kind !== 'directory') { count += 1; return node }
    const child = prepareFileTree(node.children)
    count += child.count
    return { ...node, children: child.nodes }
  })
  return { nodes: visible, count }
}

export function FileTree({ rootName, nodes }: { rootName: string; nodes: readonly FileTreeNode[] }) {
  const { t } = useTranslation()
  const tree = useMemo(() => prepareFileTree(nodes), [nodes])
  const root: FileTreeNode = { name: rootName, kind: 'directory', children: tree.nodes }
  const directoryIds: string[] = []
  const collect = (node: FileTreeNode, id: string) => {
    if (node.kind !== 'directory') return
    directoryIds.push(id)
    node.children.forEach(child => collect(child, `${id}/${child.name}`))
  }
  collect(root, 'root')
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(['root']))
  const allExpanded = directoryIds.every(id => expanded.has(id))
  const toggle = (id: string) => setExpanded(current => {
    const next = new Set(current)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const renderNode = (node: FileTreeNode, id: string) => <li key={id}>
    {node.kind === 'directory' ? <>
      <button type="button" className={`file-tree__directory${id === 'root' ? ' file-tree__directory--root' : ''}`} aria-expanded={expanded.has(id)} onClick={() => toggle(id)}>
        <svg className={expanded.has(id) ? 'is-open' : ''} viewBox="0 0 12 12" aria-hidden="true"><path d="m4 2 4 4-4 4" /></svg><img className="file-tree__folder-icon" src={expanded.has(id) ? '/asset/folder-open.svg' : '/asset/folder.svg'} alt="" /><span>{node.name}/</span>
      </button>
      {expanded.has(id) && (node.children.length ? <ul>{node.children.map(child => renderNode(child, `${id}/${child.name}`))}</ul> : <p className="file-tree__empty">{t('fileTree.emptyFolder')}</p>)}
    </> : <span className="file-tree__file">{node.name}{node.kind === 'symlink' && <small>{t('fileTree.symlink')}</small>}</span>}
  </li>
  return <section className="file-tree" aria-label={t('fileTree.files')}>
    <header className="file-tree__header">
      <h3 className="library-detail-label">{t('fileTree.files')}</h3><span className="file-tree__count">({tree.count})</span><button type="button" className="file-tree__toggle" aria-label={t(allExpanded ? 'fileTree.collapseAll' : 'fileTree.expandAll')} title={t(allExpanded ? 'fileTree.collapseAll' : 'fileTree.expandAll')} onClick={() => setExpanded(allExpanded ? new Set() : new Set(directoryIds))}>
        <img src={allExpanded ? '/asset/list-chevrons-down-up.svg' : '/asset/list-chevrons-up-down.svg'} alt="" />
      </button>
    </header>
    <div className="file-tree__surface"><ul>{renderNode(root, 'root')}</ul></div>
  </section>
}
