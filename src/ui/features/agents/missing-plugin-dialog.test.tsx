import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../../i18n'
import { MissingPluginDialog } from './missing-plugin-dialog'
it('补齐弹窗使用指定三个选项与两条简短说明', () => {
  const html = renderToStaticMarkup(<MissingPluginDialog plugins={[{ identifier: 'demo@market', name: 'demo' }]} busy={false} onChoose={() => {}} />)
  expect(html).toContain('never mind again')
  expect(html).toContain('Not now')
  expect(html).toContain('>Add</button>')
  expect(html).toContain('[ demo ]')
  expect(html).toContain('Add to ~/.claude/settings.json as disabled.')
  expect(html).toContain('Use the switch to enable / disable plugins anytime.')
  expect((html.match(/<li>/gu) ?? [])).toHaveLength(2)
})
