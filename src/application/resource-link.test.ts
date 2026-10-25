import { expect, it } from 'vitest'
import { isLibraryLinkTarget } from './resource-link'

it('Library 目录保持普通颜色，其余目标为外部链接', () => {
  for (const target of ['.ageneat/library/skills/demo', '~/.ageneat/library/skills/demo', '/Users/test/.ageneat/library/skills/demo', 'C:\\Users\\test\\.ageneat\\library\\skills\\demo']) expect(isLibraryLinkTarget(target)).toBe(true)
  for (const target of ['/Users/test/.agents/skills/demo', '/Users/test/.cc-switch/skills/demo', '/tmp/.ageneat/library-other/demo', '/Users/test/.ageneat/library/../../outside']) expect(isLibraryLinkTarget(target)).toBe(false)
})
