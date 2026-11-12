import { isAbsoluteProjectPath } from '../../domain/project-path'
import type { SessionReference, SessionSnapshot, SessionSummary, TerminalCommand } from '../../contracts/project-session'

export function parseSession(reference: SessionReference, snapshot: SessionSnapshot): SessionSummary {
  const id = reference.path.split('/').at(-1)!.replace(/\.jsonl$/, '')
  let customTitle = '', generatedTitle = '', firstMessage = '', preview = ''
  let projectPath: string | null = null
  let createdAt: string | null = null, updatedAt: string | null = null, previewTime = -Infinity
  const userMessageKeys = new Set<string>()
  let validRecords = 0
  for (const line of snapshot.content.split('\n')) {
    let record
    try { record = JSON.parse(line) } catch { continue }
    if (!record || typeof record !== 'object' || record.isSidechain === true) continue
    if (record.sessionId && record.sessionId !== id) continue
    validRecords++
    if (record.type === 'custom-title' && typeof record.customTitle === 'string') customTitle = record.customTitle
    if (record.type === 'ai-title' && typeof record.aiTitle === 'string') generatedTitle = record.aiTitle
    if (record.type === 'summary' && typeof record.summary === 'string') generatedTitle = record.summary
    if (!projectPath && typeof record.cwd === 'string' && isAbsoluteProjectPath(record.cwd)) projectPath = /^[a-z]:[\\/]$/i.test(record.cwd) ? record.cwd : record.cwd.replace(/[\\/]+$/, '') || '/'
    const time = typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : NaN
    if (Number.isFinite(time)) {
      if (!createdAt || time < Date.parse(createdAt)) createdAt = new Date(time).toISOString()
      if (!updatedAt || time > Date.parse(updatedAt)) updatedAt = new Date(time).toISOString()
    }
    // 工具回传与注入内容不是用户轮次；UUID 去重保留相同正文的独立发送。 / Exclude tool/injected records; deduplicate by UUID, not message text.
    if (record.type !== 'user' || record.isMeta || record.isCompactSummary || record.toolUseResult || record.sourceToolUseID || (record.origin?.kind && record.origin.kind !== 'human')) continue
    const content = record.message?.content
    const blocks = Array.isArray(content) ? content : []
    if (blocks.some((block) => block?.type === 'tool_result')) continue
    const text = (typeof content === 'string' ? content : blocks.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join(' ')).trim()
    if ((!text && !blocks.some((block) => block?.type === 'image')) || /^<(local-command|system-reminder|task-notification)/.test(text)) continue
    const userMessageKey = typeof record.uuid === 'string' ? record.uuid : typeof record.message?.id === 'string' ? record.message.id : null
    if (userMessageKey) userMessageKeys.add(userMessageKey)
    const plain = text.replace(/\s+/g, ' ')
    if (!firstMessage) firstMessage = plain
    if (!Number.isFinite(time) || time >= previewTime) { preview = plain; if (Number.isFinite(time)) previewTime = time }
  }
  if (!validRecords) throw new Error('Invalid session')
  return { id, reference, checksum: snapshot.checksum, title: (customTitle || generatedTitle || firstMessage).slice(0, 160), projectPath,
    createdAt, updatedAt, preview: preview.slice(0, 500), userMessageCount: userMessageKeys.size, resumeCommand: `claude --resume ${id}` }
}

export function sessionResumeCommand(session: SessionSummary): TerminalCommand {
  if (!session.projectPath || !/^[0-9a-f-]{36}$/i.test(session.id)) throw new Error('Invalid session')
  return { cwd: session.projectPath, executable: 'claude', args: ['--resume', session.id] }
}
