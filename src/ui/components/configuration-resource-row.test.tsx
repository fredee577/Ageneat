import '../i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ReadonlyResource } from './configuration-resource-row'
const resource = { id: 'mcp/github', kind: 'mcp' as const, name: 'github', path: '.claude.json', description: '', tags: [], estimatedTokens: 0 }
it('原生 MCP 复用编辑按钮，只读项不提供编辑入口', () => {
  const html = renderToStaticMarkup(<ReadonlyResource resource={resource} showStatus onEdit={() => {}} />)
  expect(html).toContain('overview-instruction-edit')
  expect(renderToStaticMarkup(<ReadonlyResource resource={{ ...resource, access: 'readOnly' }} showStatus onEdit={() => {}} />)).not.toContain('overview-instruction-edit')
  expect(renderToStaticMarkup(<ReadonlyResource resource={resource} showStatus />)).not.toContain('overview-instruction-edit')
})
