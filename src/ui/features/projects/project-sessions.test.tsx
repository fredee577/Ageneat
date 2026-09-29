import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectSessions } from './project-sessions'
import type { ProjectSessionResult } from '../../../contracts/project-session'

const effects: Array<() => void | (() => void)> = []

vi.mock('react', async (importOriginal) => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => { effects.push(effect) },
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [typeof initial === 'function' ? initial() : initial, vi.fn()],
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const cachedResult: ProjectSessionResult = { incomplete: false, sessions: [] }

describe('项目会话缓存', () => {
  beforeEach(() => { effects.length = 0 })

  it('命中同一项目的缓存时不重新读取会话文件', () => {
    const load = vi.fn()
    ProjectSessions({
      cachedResult,
      cacheVersion: 0,
      notify: vi.fn(),
      onCache: vi.fn(),
      onDeleted: vi.fn(),
      project: { agentId: 'codexCli', id: 'codexCli:/project', name: 'project', path: '/project', sessionCount: 0, sessionIds: [], source: 'sessions' },
      services: { load, remove: vi.fn(), resume: vi.fn(), startNew: vi.fn() },
    })

    effects.at(-1)?.()
    expect(load).not.toHaveBeenCalled()
  })
})
