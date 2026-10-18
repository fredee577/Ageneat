import { afterEach, expect, it, vi } from 'vitest'
import { createInitialSessionServices } from './initial-session'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { AgentAdapter } from './ports/agent-adapter'

const adapter = {
  agentId: 'claude',
  projectHistoryRequest: { agentId: 'claude', root: '.claude/projects' },
  interpretProjectHistory: (snapshot: { files: { name: string }[] }) => ({
    incomplete: false,
    projects: snapshot.files.map((file) => ({ agentId: 'claude' as const, source: 'fixture', path: file.name, sessionIds: ['session'] })),
  }),
} as unknown as AgentAdapter

const registry = { get: (agentId: string) => agentId === 'claude' ? adapter : undefined } as AdapterRegistry

afterEach(() => { vi.useRealTimers() })

it('does not launch when the project already has a session', async () => {
  const launchInitialSession = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const readProjectHistory = vi.fn(async () => ({ directories: [], files: [{ name: '/project', directory: '', content: '', truncated: false }], incomplete: false }))
  const service = createInitialSessionServices(registry, { launchInitialSession, readProjectHistory })
  await expect(service.start({ agentId: 'claude', path: '/project' })).resolves.toBe('existing')
  expect(launchInitialSession).not.toHaveBeenCalled()
  expect(readProjectHistory).toHaveBeenCalledTimes(1)
})

it('reports a launch failure without polling', async () => {
  const readProjectHistory = vi.fn(async () => ({ directories: [], files: [], incomplete: false }))
  const service = createInitialSessionServices(registry, {
    launchInitialSession: async () => ({ ok: false as const, error: { code: 'operationFailed', params: {} } }),
    readProjectHistory,
  })
  await expect(service.start({ agentId: 'claude', path: '/project' })).resolves.toBe('launchFailed')
  expect(readProjectHistory).toHaveBeenCalledTimes(1)
})

it('polls only the selected Agent until the first session is discovered', async () => {
  vi.useFakeTimers()
  const readProjectHistory = vi.fn()
    .mockResolvedValueOnce({ directories: [], files: [], incomplete: false })
    .mockResolvedValueOnce({ directories: [], files: [{ name: '/project', directory: '', content: '', truncated: false }], incomplete: false })
  const launchInitialSession = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const service = createInitialSessionServices(registry, { launchInitialSession, readProjectHistory })
  const result = service.start({ agentId: 'claude', path: '/project' })
  await vi.advanceTimersByTimeAsync(500)
  await expect(result).resolves.toBe('ready')
  expect(launchInitialSession).toHaveBeenCalledWith({ agentId: 'claude', path: '/project' })
  expect(readProjectHistory).toHaveBeenCalledTimes(2)
  expect(readProjectHistory).toHaveBeenLastCalledWith({ agentId: 'claude', root: '.claude/projects' })
})

it('历史读取不完整不能当作无会话，也不能自动启动', async () => {
  const launchInitialSession = vi.fn()
  const service = createInitialSessionServices(registry, { launchInitialSession, readProjectHistory: async () => ({ directories: [], files: [], incomplete: true }) })
  expect(await service.hasHistory({ agentId: 'claude', path: '/project' })).toMatchObject({ ok: false, error: { params: { reason: 'historyReadFailed' } } })
  expect(await service.start({ agentId: 'claude', path: '/project' })).toBe('launchFailed')
  expect(launchInitialSession).not.toHaveBeenCalled()
})
it('历史检查只读，能区分已有会话与空目录', async () => {
  const launchInitialSession = vi.fn()
  const service = createInitialSessionServices(registry, { launchInitialSession, readProjectHistory: async () => ({ directories: [], files: [{ name: '/existing', directory: '', content: '', truncated: false }], incomplete: false }) })
  expect(await service.hasHistory({ agentId: 'claude', path: '/existing/' })).toEqual({ ok: true, value: true })
  expect(await service.hasHistory({ agentId: 'claude', path: '/new' })).toEqual({ ok: true, value: false })
  expect(launchInitialSession).not.toHaveBeenCalled()
})
