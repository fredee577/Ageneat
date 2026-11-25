import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LocalFileActions } from './local-file-actions'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

it.each([
  [String.raw`\\?\C:\Users\demo\.codex\config.toml`, String.raw`C:\Users\demo\.codex\config.toml`],
  [String.raw`\\?\UNC\server\share\config.toml`, String.raw`\\server\share\config.toml`],
  ['/Users/demo/.codex/config.toml', '/Users/demo/.codex/config.toml'],
])('formats labels and tooltips while both reveal buttons retain the original path: %s', (raw, display) => {
  const reveal = vi.fn()
  const onReveal = () => reveal(raw)
  const props = { displayPath: raw, title: raw, onReveal }
  const html = renderToStaticMarkup(<LocalFileActions {...props} />)
  expect(html).toContain(`title="${display}"`)
  expect(html).toContain(`>${display}</button>`)
  const element = LocalFileActions(props)
  for (const button of element.props.children) button.props.onClick()
  expect(reveal.mock.calls).toEqual([[raw], [raw]])
})
