import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DirectoryResourceDetail } from './directory-resource-detail'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void> }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }]
  },
  useEffect: (effect: () => void) => { hooks.effects.push(effect) },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }))
vi.mock('../../components/operation-error-modal', () => ({ OperationErrorModal: ({ error }: { error: { code: string } }) => <span>error:{error.code}</span> }))
beforeEach(() => { hooks.values = []; hooks.cursor = 0; hooks.effects = [] })

it.each(['error', 'throw', 'missing', 'ambiguous'] as const)('插件读取区分失败与目录不可用：%s', async state => {
  const onMissing = vi.fn()
  const props = {
    resource: { id: 'plugin/claude/demo', kind: 'plugin', name: 'demo', path: '~/.ageneat/library/plugins/claude/demo', tags: [] },
    agentConfig: {}, availableTags: [], onResourceRead: vi.fn(), onMissing,
    readPluginFiles: async () => {
      if (state === 'throw') throw Error('read failed')
      if (state === 'error') return { ok: false, error: { code: 'pathOutOfBounds', params: {} } }
      return { ok: true, value: state === 'missing' ? { missing: true, path: '', nodes: [] } : null }
    },
  } as unknown as Parameters<typeof DirectoryResourceDetail>[0]
  DirectoryResourceDetail(props)
  hooks.effects[0]()
  for (let i = 0; i < 5; i++) await Promise.resolve()
  hooks.cursor = 0
  const html = renderToStaticMarkup(DirectoryResourceDetail(props))
  if (state === 'error' || state === 'throw') {
    expect(html).toContain('libraryDetail.unableToLoadFiles')
    expect(html).toContain(state === 'error' ? 'error:pathOutOfBounds' : 'error:operationFailed')
    expect(html).not.toContain('libraryDetail.pluginDirectoryUnavailable')
  } else expect(html).toContain('libraryDetail.pluginDirectoryUnavailable')
  expect(onMissing).toHaveBeenCalledTimes(state === 'missing' ? 1 : 0)
})
