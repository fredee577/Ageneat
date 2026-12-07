import { isAbsoluteProjectPath } from '../../domain/project-path'
import { piRules } from '../agent-rules'
import type { SessionReference, SessionSnapshot, SessionSummary, TerminalCommand } from '../../contracts/project-session'
import type { ProjectHistorySnapshot, DiscoveredProject } from '../../contracts/project-discovery'

export function parseSession(reference: SessionReference, snapshot: SessionSnapshot): SessionSummary {
  const records: Record<string, unknown>[] = snapshot.content.split('\n').flatMap(line => { try { const value = JSON.parse(line); return value && typeof value === 'object' ? [value] : [] } catch { return [] } })
  const header = records.find(record => record.type === 'session')
  const id = reference.path.match(/_([a-f\d-]{36})\.jsonl$/iu)?.[1]
  if (!header || header.id !== id || typeof header.cwd !== 'string' || !isAbsoluteProjectPath(header.cwd)) throw new Error('Invalid session')
  let title = '', preview = '', count = 0
  const times = records.flatMap(record => typeof record.timestamp === 'string' && Number.isFinite(Date.parse(record.timestamp)) ? [record.timestamp] : []).sort()
  for (const record of records) {
    if (record.type === 'session_info' && typeof record.name === 'string') title = record.name
    const message = record.message as { role?: string; content?: string | { type?: string; text?: string }[] } | undefined
    if (record.type !== 'message' || message?.role !== 'user') continue
    const text = typeof message.content === 'string' ? message.content : (message.content ?? []).filter(block => block.type === 'text').map(block => block.text ?? '').join(' ')
    if (!text.trim()) continue
    count++; preview = text.trim(); if (!title) title = preview
  }
  return { id: id!, reference, checksum: snapshot.checksum, title: title.slice(0, 160), projectPath: header.cwd, createdAt: times[0] ?? null, updatedAt: times.at(-1) ?? null, preview: preview.slice(0, 500), userMessageCount: count, origin: 'cli', resumeCommand: `pi --session ${id}` }
}
export function sessionResumeCommand(session: SessionSummary): TerminalCommand {
  if (!session.projectPath || !/^[a-f\d-]{36}$/iu.test(session.id)) throw new Error('Invalid session')
  return { cwd: session.projectPath, executable: 'pi', args: ['--session', session.id] }
}
export const projectHistoryRequest = { agentId: 'piAgent' as const, root: piRules.projectHistoryRoot }
export function interpretProjectHistory(snapshot: ProjectHistorySnapshot) {
  const groups = new Map<string, DiscoveredProject>()
  let incomplete = snapshot.incomplete
  for (const file of snapshot.files) {
    if (!/_[a-f\d-]{36}\.jsonl$/iu.test(file.name)) continue
    const path = `${piRules.projectHistoryRoot}/${file.directory}/${file.name}`
    try {
      const session = parseSession({ agentId: 'piAgent', path }, { content: file.content + '\n' + (file.tailContent ?? ''), checksum: '' })
      const group = groups.get(session.projectPath!) ?? { agentId: 'piAgent', source: piRules.projectHistoryRoot, path: session.projectPath, sessionIds: [], sessionFiles: [], createdBy: 'cli' }
      group.sessionIds.push(session.id); group.sessionFiles!.push({ id: session.id, path, title: session.title })
      const created = session.createdAt ? Date.parse(session.createdAt) : undefined, updated = session.updatedAt ? Date.parse(session.updatedAt) : file.modifiedAt
      if (created !== undefined) group.createdAt = Math.min(group.createdAt ?? created, created)
      if (updated !== undefined) group.updatedAt = Math.max(group.updatedAt ?? updated, updated)
      groups.set(session.projectPath!, group)
    } catch { incomplete = true }
  }
  return { projects: [...groups.values()], incomplete }
}
