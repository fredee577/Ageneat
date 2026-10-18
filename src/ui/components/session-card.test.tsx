import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { SessionCard, type SessionCardData } from './session-card'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }))
const base: SessionCardData = { title: 'Session', projectPath: '/project', createdAt: null, updatedAt: null, preview: '', userMessageCount: 0, resumeCommand: 'codex resume id' }
const render = (session: SessionCardData, busy = false) => renderToStaticMarkup(<SessionCard session={session} busy={busy} onResume={() => {}} onDelete={() => {}} onCopy={() => {}} />)
it('终端会话保留恢复和删除；App 无项目路径也能恢复且不显示删除', () => {
  expect(render(base)).toContain('session.delete')
  const html = render({ ...base, projectPath: null, actions: { resume: { kind: 'appLink', url: 'codex://threads/id' }, delete: false } })
  expect(html).toContain('session.resume')
  expect(html).not.toContain('session.delete')
  expect(html).not.toContain('disabled')
})
it('不可恢复或操作中时禁用控件', () => {
  const unknown = render({ ...base, actions: { resume: null, delete: false } })
  expect(unknown.match(/disabled=""/g)).toHaveLength(2)
  expect(unknown).not.toContain('session.delete')
  expect(render(base, true).match(/disabled=""/g)).toHaveLength(2)
})
