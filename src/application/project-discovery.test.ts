import { expect, it } from 'vitest'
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
    { agentId: 'claudeCli', source: 'one', path: '/old', sessionIds: ['a'], updatedAt: 10 },
    { agentId: 'claudeCli', source: 'two', path: '/new', sessionIds: ['b'], updatedAt: 30 },
    { agentId: 'claudeCli', source: 'three', path: '/old', sessionIds: ['c'], updatedAt: 20 },
  ] })
  const service = createProjectDiscoveryServices([adapter], async () => ({ directories: [], files: [], incomplete: false }), async (path) => path === '/new')
  const result = await service.load()
  expect(result.projects.map(({ path, updatedAt, managed }) => ({ path, updatedAt, managed }))).toEqual([
    { path: '/new', updatedAt: 30, managed: true }, { path: '/old', updatedAt: 20, managed: false },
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
