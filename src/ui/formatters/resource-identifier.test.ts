import { expect, it } from 'vitest'
import { formatResourceIdentifier } from './resource-identifier'

it('缩短本地路径标识，保留包来源与市场标识', () => {
  for (const path of ['../../../.pi/agent/learning/hello-pi-package', '~/.pi/agent/learning/hello-pi-package/', '/Users/demo/hello-pi-package', 'C:\\Users\\demo\\hello-pi-package']) expect(formatResourceIdentifier(path)).toBe('hello-pi-package')
  expect(formatResourceIdentifier('extension:~/.pi/agent/learning/hello.ts')).toBe('hello.ts')
  for (const id of ['review-toolkit@market', 'npm:@scope/demo', undefined, '']) expect(formatResourceIdentifier(id)).toBe(id)
})
