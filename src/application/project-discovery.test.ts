import { expect, it, vi } from 'vitest'
import { createProjectDiscoveryServices } from './project-discovery'
import { ClaudeAdapter } from '../adapters/claude/adapter'

it('merges Windows extended paths with ordinary spellings while retaining the raw I/O path', async () => {
  const adapter = new ClaudeAdapter()
  const extended = String.raw`\\?\C:\work\demo`
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'one', path: 'C:\\work\\demo', sessionIds: ['a'] },
    { agentId: 'claude', source: 'two', path: extended, sessionIds: ['b'] },
  ] })
  const validate = vi.fn(async () => ({ ok: true as const, value: undefined }))
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), undefined, undefined, validate)
  const result = await service.load()
  expect(result.projects).toHaveLength(1)
  expect(result.projects[0]).toMatchObject({ id: 'claude:C:/work/demo', sessionCount: 2 })
  expect(validate).toHaveBeenCalledWith(extended)
})

it('merges full paths and unique sessions, retaining same-name folders at different paths', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'one', path: '/first/demo', sessionIds: ['a', 'b'] },
    { agentId: 'claude', source: 'two', path: '/first/demo', sessionIds: ['b', 'c'] },
    { agentId: 'claude', source: 'three', path: '/second/demo', sessionIds: ['a'] },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
  const result = await service.load()
  expect(service.agentIds).toEqual(['claude'])
  expect(result.projects).toHaveLength(2)
  expect(result.projects[0]).toMatchObject({ name: 'demo', path: '/first/demo', sessionCount: 3 })
})

it('returns a transient failure signal when reading fails', async () => {
  const service = createProjectDiscoveryServices([new ClaudeAdapter()], async () => { throw new Error('unreadable') })
  expect(await service.load()).toEqual({ projects: [], incomplete: true })
})

it('sorts by newest session update after merging and reads management status', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'one', path: '/old', sessionIds: ['a'], createdAt: 10, updatedAt: 10 },
    { agentId: 'claude', source: 'two', path: '/new', sessionIds: ['b'], createdAt: 15, updatedAt: 30 },
    { agentId: 'claude', source: 'three', path: '/old', sessionIds: ['c'], createdAt: 5, updatedAt: 20 },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), async (path) => path === '/new')
  const result = await service.load()
  expect(result.projects.map(({ path, createdAt, updatedAt, managed }) => ({ path, createdAt, updatedAt, managed }))).toEqual([
    { path: '/new', createdAt: 15, updatedAt: 30, managed: true }, { path: '/old', createdAt: 5, updatedAt: 20, managed: false },
  ])
})

it('keeps projects visible and reports unreadable management files', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [{ agentId: 'claude', source: 'one', path: '/project', sessionIds: ['a'] }] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), async () => { throw new Error('unreadable') })
  const result = await service.load()
  expect(result.incomplete).toBe(true)
  expect(result.projects[0].managed).toBe(false)
})

it('hides only unresolved empty directories and preserves projects with a path or sessions', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'empty', path: null, sessionIds: [] },
    { agentId: 'claude', source: 'known', path: '/project', sessionIds: [] },
    { agentId: 'claude', source: 'unresolved', path: null, sessionIds: ['a'] },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
  const result = await service.load({ 'projects.missing': false })
  expect(result.projects.map((project) => project.source).sort()).toEqual(['known', 'unresolved'])
  expect(result.incomplete).toBe(false)
})

it('filters Adapter-tagged projects without scanning history again', async () => {
  const adapter = new ClaudeAdapter()
  Object.assign(adapter, { projectListFilters: [{ id: 'claude.scratch', labelKey: 'filters.scratch', defaultEnabled: false, userConfigurable: true }] })
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'scratch', path: '/scratch', sessionIds: ['a'], filterReasons: ['claude.scratch'] },
    { agentId: 'claude', source: 'project', path: '/project', sessionIds: ['b'] },
  ] })
  const read = vi.fn(async () => ({ directories: [], files: [], incomplete: false }))
  const service = createProjectDiscoveryServices([adapter], read)
  expect((await service.load()).projects.map((project) => project.path)).toEqual(['/project', '/scratch'])
  expect((await service.load({ 'claude.scratch': true })).projects.map((project) => project.path)).toEqual(['/project'])
  expect(read).toHaveBeenCalledTimes(1)
})

it('Home 历史保留会话并标记继承，普通子目录仍检查项目配置', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'home', path: '/home/user', sessionIds: ['one'] },
    { agentId: 'claude', source: 'child', path: '/home/user/project', sessionIds: ['two'] },
  ] })
  const isManaged = vi.fn(async () => true)
  const services = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), isManaged, async path => path === '/home/user')
  const { projects } = await services.load()
  expect(projects.find(project => project.path === '/home/user')).toMatchObject({ isHomeDirectory: true, managed: false, sessionCount: 1 })
  expect(projects.find(project => project.path === '/home/user/project')).toMatchObject({ isHomeDirectory: false, managed: true })
  expect(isManaged).toHaveBeenCalledTimes(1)
})

it('默认隐藏缺失与无效路径，保留读取失败，关闭过滤可查看原因且刷新重新检查', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: ['/gone', '/', '/denied', '/ok'].map(path => ({ agentId: 'claude' as const, source: path, path, sessionIds: [path] })) })
  let restored = false
  const read = vi.fn(async () => ({ directories: [], files: [], incomplete: false }))
  const validate = vi.fn(async (path: string) => path === '/denied' || (path === '/gone' && !restored)
    ? { ok: false as const, error: { code: 'preconditionFailed' as const, params: { reason: path === '/denied' ? 'readFailed' : 'missingFolder' } } }
    : { ok: true as const, value: undefined })
  const service = createProjectDiscoveryServices([adapter], read, async () => false, undefined, validate)
  expect(service.filters).toContainEqual({ id: 'projects.missing', labelKey: 'projects.hideMissing', defaultEnabled: true, userConfigurable: true })
  const filtered = await service.load()
  expect(filtered.projects.map(p => p.path).sort()).toEqual(['/denied', '/ok'])
  expect(filtered.incomplete).toBe(true)
  const all = await service.load({ 'projects.missing': false })
  expect(all.projects.find(p => p.path === '/gone')?.pathStatus).toBe('missing')
  expect(all.projects.find(p => p.path === '/')?.pathStatus).toBe('invalid')
  expect(all.projects.find(p => p.path === '/denied')?.pathStatus).toBe('unreadable')
  expect(read).toHaveBeenCalledTimes(1)
  restored = true
  expect((await service.load({}, true)).projects.find(p => p.path === '/gone')?.pathStatus).toBe('available')
})

it('创建来源取最早会话，无来源和相同时间的冲突显示未知', async () => {
  const adapter = new ClaudeAdapter()
  const first = { agentId: 'claude' as const, source: 'first', path: '/project', sessionIds: ['a'], createdAt: 10, createdBy: 'cli' as const }
  const later = { ...first, source: 'later', sessionIds: ['b'], createdAt: 20, createdBy: 'desktop' as const }
  for (const projects of [[first, later], [later, first]]) {
    adapter.interpretProjectHistory = () => ({ incomplete: false, projects })
    const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
    expect((await service.load()).projects[0]).toMatchObject({ createdAt: 10, createdBy: 'cli' })
  }
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [first, { ...later, createdAt: 10 }] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
  expect((await service.load()).projects[0].createdBy).toBe('unknown')
})

it('加载与刷新列表只读取管理状态，显示外部纳管后的最新结果', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'one', path: '/project', sessionIds: ['a'] },
  ] })
  let managed = false
  const read = vi.fn(async () => ({ directories: [], files: [], incomplete: false }))
  const isManaged = vi.fn(async () => managed)
  const service = createProjectDiscoveryServices([adapter], read, isManaged)
  expect((await service.load()).projects[0].managed).toBe(false)
  expect((await service.load({}, true)).projects[0].managed).toBe(false)
  managed = true
  expect((await service.load({}, true)).projects[0].managed).toBe(true)
  expect(read).toHaveBeenCalledTimes(3)
  expect(isManaged).toHaveBeenCalledTimes(3)
})


it('merges Windows separators without merging case-sensitive directory names', async () => {
  const adapter = new ClaudeAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claude', source: 'one', path: String.raw`c:\work\demo`, sessionIds: ['a'] },
    { agentId: 'claude', source: 'two', path: 'C:/work/demo', sessionIds: ['b'] },
    { agentId: 'claude', source: 'three', path: 'C:/work/Demo', sessionIds: ['c'] },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
  const result = await service.load()
  expect(result.projects).toHaveLength(2)
  expect(result.projects.find(project => project.name === 'demo')?.sessionCount).toBe(2)
})

it('supplements Claude history with registered projects and keeps missing-folder filtering', async () => {
  const sessionId = '12345678-1234-1234-1234-123456789012'
  const service = createProjectDiscoveryServices([new ClaudeAdapter()], async () => ({
    indexContent: JSON.stringify({ projects: {
      '/existing': { lastSessionId: 'deleted-session' },
      '/active/': {}, '/missing': {}, 'relative/path': {},
    } }),
    directories: ['active'],
    files: [{ directory: 'active', name: `${sessionId}.jsonl`, content: JSON.stringify({ sessionId, cwd: '/active' }), truncated: false, modifiedAt: 123 }],
    incomplete: false,
  }), async () => false, async () => false, async (path) => path === '/missing'
    ? { ok: false, error: { code: 'invalidRequest', messageKey: 'error', params: { reason: 'missingFolder' } } }
    : { ok: true, value: undefined })
  const result = await service.load()
  expect(result.incomplete).toBe(false)
  expect(result.projects.map(({ path, sessionCount }) => ({ path, sessionCount }))).toEqual([
    { path: '/active', sessionCount: 1 }, { path: '/existing', sessionCount: 0 },
  ])
  expect(result.projects[0].sessionFiles).toHaveLength(1)
})
