import { expect, it, vi } from 'vitest'
import { createProjectSessionServices } from './project-session'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { SessionGateway } from '../contracts/project-session'

const id = '12345678-1234-1234-1234-123456789012'
const path = `.claude/projects/project/${id}.jsonl`
const project = { id: 'project', agentId: 'claudeCli' as const, source: 'project', path: '/project', name: 'project', sessionIds: [id], sessionCount: 1, sessionFiles: [{ id, path }] }
it('loads summaries and passes separate terminal parameters and deletion preconditions', async () => {
  const gateway: SessionGateway = {
    readSession: vi.fn(async () => ({ content: JSON.stringify({ type: 'user', uuid: 'one', sessionId: id, cwd: '/project', message: { content: 'Hello' } }), checksum: 'hash' })),
    deleteSession: vi.fn(async () => {}), launchSession: vi.fn(async () => {}), launchNewProjectSession: vi.fn(async () => {}),
  }
  const service = createProjectSessionServices(createAdapterRegistry(), gateway, () => 'custom-terminal')
  const result = await service.load(project)
  expect(result.incomplete).toBe(false)
  expect(result.sessions[0].userMessageCount).toBe(1)
  await service.resume(result.sessions[0])
  expect(gateway.launchSession).toHaveBeenCalledWith({ reference: { agentId: 'claudeCli', path }, command: { cwd: '/project', executable: 'claude', args: ['--resume', id] }, terminalId: 'custom-terminal' })
  await service.remove(result.sessions[0])
  expect(gateway.deleteSession).toHaveBeenCalledWith({ reference: { agentId: 'claudeCli', path }, checksum: 'hash' })
  await service.startNew(project)
  expect(gateway.launchNewProjectSession).toHaveBeenCalledWith({ path: '/project', agentId: 'claudeCli' })
})
it('does not attribute records to a different project and reports read failures without throwing away the list', async () => {
  const gateway: SessionGateway = { readSession: async () => { throw new Error('missing') }, deleteSession: async () => {}, launchSession: async () => {}, launchNewProjectSession: async () => {} }
  const service = createProjectSessionServices(createAdapterRegistry(), gateway)
  expect(await service.load(project)).toEqual({ sessions: [], incomplete: true })
  gateway.readSession = async () => ({ checksum: 'hash', content: JSON.stringify({ sessionId: id, type: 'user', cwd: '/other', message: { content: 'Hello' } }) })
  expect(await service.load(project)).toEqual({ sessions: [], incomplete: true })
})

it('supports Codex titles, resume and deletion through the same service', async () => {
  const path = `.codex/sessions/2026/09/25/rollout-2026-09-25T10-00-00-${id}.jsonl`
  const reference = { agentId: 'codexCli' as const, path, title: 'Saved title' }
  const gateway: SessionGateway = {
    readSession: vi.fn(async () => ({ content: JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/project', source: 'cli' } }), checksum: 'hash' })),
    deleteSession: vi.fn(async () => {}), launchSession: vi.fn(async () => {}), launchNewProjectSession: vi.fn(async () => {}),
  }
  const service = createProjectSessionServices(createAdapterRegistry(), gateway, () => 'system')
  const result = await service.load({ ...project, agentId: 'codexCli', sessionFiles: [{ id, path, title: 'Saved title' }] })
  expect(result.incomplete).toBe(false)
  expect(result.sessions[0].title).toBe('Saved title')
  expect(result.sessions[0].resumeCommand).toBe(`codex resume ${id}`)
  await service.resume(result.sessions[0])
  expect(gateway.launchSession).toHaveBeenCalledWith({ reference, command: { cwd: '/project', executable: 'codex', args: ['resume', id] }, terminalId: 'system' })
  await service.remove(result.sessions[0])
  expect(gateway.deleteSession).toHaveBeenCalledWith({ reference, checksum: 'hash' })
})
