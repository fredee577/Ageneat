import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../i18n'
import { FileTree, prepareFileTree, type FileTreeNode } from './file-tree'

const nodes: FileTreeNode[] = [
  { name: 'SKILL.md', kind: 'file', children: [] },
  { name: '.DS_Store', kind: 'file', children: [] },
  { name: 'resource-meta.json', kind: 'file', children: [] },
  { name: 'references', kind: 'directory', children: [
    { name: 'guide.md', kind: 'file', children: [] },
    { name: 'meta.json', kind: 'file', children: [] },
    { name: '.DS_Store', kind: 'file', children: [] },
  ] },
]
it('递归排除隐藏文件，数量不包含目录且不修改输入', () => {
  const result = prepareFileTree(nodes)
  expect(result.count).toBe(2)
  expect(result.nodes.map(node => node.name)).toEqual(['SKILL.md', 'references'])
  expect(result.nodes[1].children.map(node => node.name)).toEqual(['guide.md'])
  expect(nodes[3].children).toHaveLength(3)
})
it('默认展开第一层，加粗根目录并提供全部展开入口', () => {
  const html = renderToStaticMarkup(<FileTree rootName="demo" nodes={nodes} />)
  expect(html).toContain('demo/')
  expect(html).toContain('(2)')
  expect(html).toContain('Expand all folders')
  expect(html).toContain('SKILL.md')
  expect(html).not.toContain('guide.md')
  expect(html).toContain('file-tree__directory--root')
  expect(html).toContain('/asset/folder-open.svg')
  expect(html).toContain('/asset/folder.svg')
  expect(html).not.toContain('.DS_Store')
})
