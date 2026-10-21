import { expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import '../i18n'
import { ResourceLockIndicator } from './resource-lock-indicator'

it('未纳入 Lock 显示红点与提示，已纳入不显示', () => {
  expect(renderToStaticMarkup(<ResourceLockIndicator locked hasProjectLock />)).toBe('')
  const html = renderToStaticMarkup(<ResourceLockIndicator locked={false} hasProjectLock />)
  expect(html).toContain('resource-lock-indicator')
  expect(html).toContain('Not managed by Ageneat.\nClick Edit, then Apply.')
})

it('没有项目 Lock 时提示新建配置', () => {
  const html = renderToStaticMarkup(<ResourceLockIndicator locked={false} hasProjectLock={false} />)
  expect(html).toContain('Click + New Custom, then Apply.')
  expect(html).not.toContain('Click Edit')
})
