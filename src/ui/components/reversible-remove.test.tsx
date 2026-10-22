import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values: { name: string }) => key === 'reversibleRemove.restore' ? `Restore ${values.name}` : `Remove ${values.name}` }) }))
import { ReversibleRemove } from './reversible-remove'

it('删除后仍保留标签并提供可用的恢复按钮，禁用仅由调用方决定', () => {
  const onToggle = vi.fn()
  const normal = renderToStaticMarkup(<ReversibleRemove name="Prompt" removed={false} onToggle={onToggle}>Prompt</ReversibleRemove>)
  const removed = renderToStaticMarkup(<ReversibleRemove name="Prompt" removed onToggle={onToggle}>Prompt</ReversibleRemove>)
  expect(normal).toContain('Remove Prompt')
  expect(removed).toContain('Restore Prompt')
  expect(removed).toContain('is-removed')
  expect(removed).not.toContain('disabled=')
  expect(removed).not.toContain('>+</span>')
  expect(normal).not.toContain('>−</button>')
  expect(removed.match(/<button/g)).toHaveLength(1)
  expect(renderToStaticMarkup(<ReversibleRemove name="Prompt" removed disabled onToggle={onToggle}>Prompt</ReversibleRemove>)).toContain('disabled=""')
  const element = ReversibleRemove({ name: 'Prompt', removed: true, onToggle, children: 'Prompt' })
  element.props.onClick()
  expect(onToggle).toHaveBeenCalledOnce()
})
