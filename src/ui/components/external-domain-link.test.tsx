import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ExternalDomainLink } from './external-domain-link'

it('展示域名和外链图标，点击传递含完整路径的地址', () => {
  const url = 'https://platform.deepseek.com/api_keys'
  const onOpen = vi.fn()
  const element = ExternalDomainLink({ url, onOpen })
  const html = renderToStaticMarkup(element)
  expect(html).toContain('>platform.deepseek.com</span><img')
  expect(html).toContain('title="https://platform.deepseek.com/api_keys"')
  element.props.onClick()
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(url)
})
