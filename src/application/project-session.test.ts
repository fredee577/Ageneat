import { expect, it, vi } from 'vitest'
import { createProjectSessionServices } from './project-session'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { SessionGateway } from '../contracts/project-session'

const id = '12345678-1234-1234-1234-123456789012'
const path = `.claude/projects/project/${id}.jsonl`
const project = { id: 'project', agentId: 'claude' as const, source: 'project', path: '/project', name: 'project', sessionIds: [id], sessionCount: 1, sessionFiles: [{ id, path }] }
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
  expect(gateway.launchSession).toHaveBeenCalledWith({ reference: { agentId: 'claude', path }, command: { cwd: '/project', executable: 'claude', args: ['--resume', id] }, terminalId: 'custom-terminal' })
  await service.remove(result.sessions[0])
  expect(gateway.deleteSession).toHaveBeenCalledWith({ reference: { agentId: 'claude', path }, checksum: 'hash' })
  await service.startNew(project)
  expect(gateway.launchNewProjectSession).toHaveBeenCalledWith({ path: '/project', agentId: 'claude' })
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
  const reference = { agentId: 'codex' as const, path, title: 'Saved title' }
  const gateway: SessionGateway = {
    readSession: vi.fn(async () => ({ content: JSON.stringify({ type: 'session_meta', payload: { id, cwd: '/project', source: 'cli', originator: 'codex-tui' } }), checksum: 'hash' })),
    deleteSession: vi.fn(async () => {}), launchSession: vi.fn(async () => {}), launchNewProjectSession: vi.fn(async () => {}),
  }
  const service = createProjectSessionServices(createAdapterRegistry(), gateway, () => 'system')
  const result = await service.load({ ...project, agentId: 'codex', sessionFiles: [{ id, path, title: 'Saved title' }] })
  expect(result.incomplete).toBe(false)
  expect(result.sessions[0].title).toBe('Saved title')
  expect(result.sessions[0].resumeCommand).toBe(`codex resume ${id}`)
  await service.resume(result.sessions[0])
  expect(gateway.launchSession).toHaveBeenCalledWith({ reference, command: { cwd: '/project', executable: 'codex', args: ['resume', id] }, terminalId: 'system' })
  await service.remove(result.sessions[0])
  expect(gateway.deleteSession).toHaveBeenCalledWith({ reference, checksum: 'hash' })
})

it('混合项目逐会话打开 App，禁止删除；纯 CLI 与不完整状态独立处理', async () => {
  const secondId = '22345678-1234-1234-1234-123456789012'
  const files = [id, secondId].map(id => ({ id, path: `.codex/sessions/2026/09/25/rollout-2026-09-25T10-00-00-${id}.jsonl` }))
  let desktop = true
  const gateway: SessionGateway = {
    readSession: vi.fn(async reference => ({ checksum: 'hash', content: JSON.stringify({ type: 'session_meta', payload: {
      id: reference.path.includes(secondId) ? secondId : id, cwd: '/project',
      source: desktop && reference.path.includes(secondId) ? 'vscode' : 'cli',
      originator: desktop && reference.path.includes(secondId) ? 'Codex Desktop' : 'codex-tui',
    } }) })),
    openSessionLink: vi.fn(async () => {}), deleteSession: vi.fn(async () => {}), launchSession: vi.fn(async () => {}), launchNewProjectSession: vi.fn(async () => {}),
  }
  const service = createProjectSessionServices(createAdapterRegistry(), gateway)
  const input = { ...project, agentId: 'codex' as const, sessionFiles: files }
  const mixed = await service.load(input)
  for (const session of mixed.sessions) {
    expect(session.actions?.delete).toBe(false)
    expect(session.resumeCommand).toBe(`open "codex://threads/${session.id}"`)
    await service.resume(session)
    expect(gateway.openSessionLink).toHaveBeenLastCalledWith({ reference: session.reference, url: `codex://threads/${session.id}` })
    await expect(service.remove(session)).rejects.toThrow()
  }
  expect(gateway.launchSession).not.toHaveBeenCalled()
  expect(gateway.deleteSession).not.toHaveBeenCalled()
  desktop = false
  const cli = await service.load(input)
  expect(cli.sessions.every(item => item.actions?.delete && item.actions.resume?.kind === 'terminal')).toBe(true)
  const incomplete = await service.load({ ...input, sessionsIncomplete: true })
  expect(incomplete.sessions.every(item => !item.actions?.delete)).toBe(true)
  const discoveryIncomplete = await service.load({ ...input, discoveryIncomplete: true })
  expect(discoveryIncomplete.incomplete).toBe(false)
  expect(discoveryIncomplete.sessions).toHaveLength(2)
  expect(discoveryIncomplete.sessions.every(item => !item.actions?.delete)).toBe(true)
})
