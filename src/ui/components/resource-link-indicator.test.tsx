import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../i18n'
import { ResourceLinkIndicator } from './resource-link-indicator'
import { ManagedResources } from './configuration-overview'
import { NativeResourceRow, PreviewResource } from './configuration-resource-row'

it('仅链接显示图标和完整目标提示', () => {
  expect(renderToStaticMarkup(<ResourceLinkIndicator />)).toBe('')
  expect(renderToStaticMarkup(<ResourceLinkIndicator target=".ageneat/library/skills/demo" />)).toContain('~/'+'.ageneat/library/skills/demo')
  expect(renderToStaticMarkup(<ResourceLinkIndicator target="../shared/demo" />)).toContain('aria-label="Link target: ../shared/demo"')
})

it('Overview 的纳管和未纳管链接在名称后显示，红点及状态在图标后', () => {
  const html = renderToStaticMarkup(<ManagedResources resources={[{ id: 'skill/locked', name: 'locked', kind: 'skill', path: '/library/demo', description: '', tags: [], estimatedTokens: 0, previewTarget: '/shared/locked', skillMode: 'symlink' }]} autoImports={{ issues: [], rows: [{ resourceId: 'skill/native', name: 'native', kind: 'skill', path: 'skills/native', target: '/library/native', directTarget: '/shared/native', status: 'importing' }] }} showLockIndicators />)
  expect(html).toContain('Link target: /shared/locked')
  expect(html).toContain('Link target: /shared/native')
  expect(html).toContain('class="project-preview-resource projects-overview-resource"')
  const tail = html.slice(html.indexOf('Link target: /shared/native'))
  expect(tail.indexOf('resource-lock-indicator')).toBeLessThan(tail.indexOf('project-import-status'))
})

it('Edit 已纳管及原生链接在状态前显示，待写入 Symlink 不提前标记', () => {
  const props = { disabled: false, onRemove: vi.fn(), onModeChange: vi.fn() }
  const html = renderToStaticMarkup(<NativeResourceRow {...props} resource={{ kind: 'skill', name: 'demo', resourceId: 'skill/demo', path: 'skills/demo', expectedHash: 'hash', action: 'retain', status: 'notInLibrary', symlink: true, managed: false, target: '/shared/demo' }} />)
  expect(html.indexOf('resource-link-indicator')).toBeLessThan(html.indexOf('is-not-in-library'))
  const resource = { id: 'skill/demo', name: 'demo', kind: 'skill' as const, path: '/library/demo', description: '', tags: [], estimatedTokens: 0, skillMode: 'symlink' as const }
  expect(renderToStaticMarkup(<PreviewResource {...props} resource={resource} />)).not.toContain('resource-link-indicator')
  expect(renderToStaticMarkup(<PreviewResource {...props} resource={{ ...resource, previewTarget: '/shared/demo' }} />)).toContain('Link target: /shared/demo')
})

it('Library 链接保留灰色，外部目标使用红色样式', () => {
  expect(renderToStaticMarkup(<ResourceLinkIndicator target=".ageneat/library/skills/demo" />)).not.toContain('is-external')
  expect(renderToStaticMarkup(<ResourceLinkIndicator target="/Users/test/.agents/skills/demo" />)).toContain('resource-link-indicator is-external')
})


it('Edit 原有链接切换 Copy 显示 unlink，切回 Link 恢复 / reflects pending link mode', () => {
  const props = { disabled: false, onRemove: vi.fn(), onModeChange: vi.fn() }
  const native = { kind: 'skill' as const, name: 'demo', resourceId: 'skill/demo', path: 'skills/demo', expectedHash: 'hash', action: 'retain' as const, status: 'existing' as const, symlink: true, managed: false, target: '/shared/demo' }
  expect(renderToStaticMarkup(<NativeResourceRow {...props} resource={native} mode="copy" />)).toContain('/unlink.svg')
  expect(renderToStaticMarkup(<NativeResourceRow {...props} resource={native} mode="symlink" />)).not.toContain('/unlink.svg')
  expect(renderToStaticMarkup(<NativeResourceRow {...props} resource={{ ...native, status: 'notInLibrary' }} mode="copy" />)).not.toContain('/unlink.svg')
  const resource = { id: 'skill/demo', name: 'demo', kind: 'skill' as const, path: '/library/demo', description: '', tags: [], estimatedTokens: 0, skillMode: 'copy' as const, previewTarget: '/shared/demo' }
  expect(renderToStaticMarkup(<PreviewResource {...props} resource={resource} />)).toContain('/unlink.svg')
  expect(renderToStaticMarkup(<PreviewResource {...props} resource={{ ...resource, previewTarget: undefined }} />)).not.toContain('/unlink.svg')
})
