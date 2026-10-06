import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { InitialSessionCard } from './initial-session-card'

vi.mock('react-dom', () => ({ createPortal: (children: ReactNode) => children }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => vi.unstubAllGlobals())

it.each(['existing', 'applied'] as const)('%s 只显示配置应用成功，不显示首个会话文案', state => {
  vi.stubGlobal('document', { body: {} })
  const html = renderToStaticMarkup(<InitialSessionCard state={state} onClose={() => {}} />)
  expect(html).toContain('projectWrite.saved')
  expect(html).toContain('is-success')
  expect(html).not.toContain('<p>')
  expect(html).not.toContain('initialSession.ready')
})

it('本次启动成功保留项目创建和首个会话就绪文案', () => {
  vi.stubGlobal('document', { body: {} })
  const html = renderToStaticMarkup(<InitialSessionCard state="ready" onClose={() => {}} />)
  expect(html).toContain('initialSession.ready')
  expect(html).toContain('<p>initialSession.readyDescription</p>')
})
