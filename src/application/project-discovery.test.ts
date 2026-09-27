import { expect, it, vi } from 'vitest'
import { createProjectDiscoveryServices } from './project-discovery'
import { ClaudeCliAdapter } from '../adapters/claude-cli/adapter'

it('merges full paths and unique sessions, retaining same-name folders at different paths', async () => {
  const adapter = new ClaudeCliAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claudeCli', source: 'one', path: '/first/demo', sessionIds: ['a', 'b'] },
    { agentId: 'claudeCli', source: 'two', path: '/first/demo', sessionIds: ['b', 'c'] },
    { agentId: 'claudeCli', source: 'three', path: '/second/demo', sessionIds: ['a'] },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
  const result = await service.load()
  expect(service.agentIds).toEqual(['claudeCli'])
  expect(result.projects).toHaveLength(2)
  expect(result.projects[0]).toMatchObject({ name: 'demo', path: '/first/demo', sessionCount: 3 })
})

it('returns a transient failure signal when reading fails', async () => {
  const service = createProjectDiscoveryServices([new ClaudeCliAdapter()], async () => { throw new Error('unreadable') })
  expect(await service.load()).toEqual({ projects: [], incomplete: true })
})

it('sorts by newest session update after merging and reads management status', async () => {
  const adapter = new ClaudeCliAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claudeCli', source: 'one', path: '/old', sessionIds: ['a'], createdAt: 10, updatedAt: 10 },
    { agentId: 'claudeCli', source: 'two', path: '/new', sessionIds: ['b'], createdAt: 15, updatedAt: 30 },
    { agentId: 'claudeCli', source: 'three', path: '/old', sessionIds: ['c'], createdAt: 5, updatedAt: 20 },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), async (path) => path === '/new')
  const result = await service.load()
  expect(result.projects.map(({ path, createdAt, updatedAt, managed }) => ({ path, createdAt, updatedAt, managed }))).toEqual([
    { path: '/new', createdAt: 15, updatedAt: 30, managed: true }, { path: '/old', createdAt: 5, updatedAt: 20, managed: false },
  ])
})

it('keeps projects visible and reports unreadable management files', async () => {
  const adapter = new ClaudeCliAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [{ agentId: 'claudeCli', source: 'one', path: '/project', sessionIds: ['a'] }] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), async () => { throw new Error('unreadable') })
  const result = await service.load()
  expect(result.incomplete).toBe(true)
  expect(result.projects[0].managed).toBe(false)
})

it('hides only unresolved empty directories and preserves projects with a path or sessions', async () => {
  const adapter = new ClaudeCliAdapter()
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claudeCli', source: 'empty', path: null, sessionIds: [] },
    { agentId: 'claudeCli', source: 'known', path: '/project', sessionIds: [] },
    { agentId: 'claudeCli', source: 'unresolved', path: null, sessionIds: ['a'] },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }))
  const result = await service.load()
  expect(result.projects.map((project) => project.source).sort()).toEqual(['known', 'unresolved'])
  expect(result.incomplete).toBe(false)
})

it('filters Adapter-tagged projects without scanning history again', async () => {
  const adapter = new ClaudeCliAdapter()
  Object.assign(adapter, { projectListFilters: [{ id: 'claudeCli.scratch', labelKey: 'filters.scratch', defaultEnabled: false, userConfigurable: true }] })
  adapter.interpretProjectHistory = () => ({ incomplete: false, projects: [
    { agentId: 'claudeCli', source: 'scratch', path: '/scratch', sessionIds: ['a'], filterReasons: ['claudeCli.scratch'] },
    { agentId: 'claudeCli', source: 'project', path: '/project', sessionIds: ['b'] },
  ] })
  const read = vi.fn(async () => ({ directories: [], files: [], incomplete: false }))
  const service = createProjectDiscoveryServices([adapter], read)
  expect((await service.load()).projects.map((project) => project.path)).toEqual(['/project', '/scratch'])
  expect((await service.load({ 'claudeCli.scratch': true })).projects.map((project) => project.path)).toEqual(['/project'])
  expect(read).toHaveBeenCalledTimes(1)
})
