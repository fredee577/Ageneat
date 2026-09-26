import type { SessionReference, SessionSnapshot, SessionSummary, TerminalCommand } from '../../contracts/project-session'

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const filename = new RegExp(`^rollout-\\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}-(${uuid})(?:_${uuid})?\\.jsonl$`, 'i')
export function sessionFileId(name: string): string | null { return name.match(filename)?.[1] ?? null }
type RecordValue = Record<string, any>

export function sessionRecords(content: string): RecordValue[] {
  return content.split('\n').flatMap((line) => {
    try { const record = JSON.parse(line); return record && typeof record === 'object' && !Array.isArray(record) ? [record] : [] }
    catch { return [] }
  })
}

export function sessionMetadata(content: string, expectedId: string) {
  const records = sessionRecords(content).filter((record) => record.type === 'session_meta')
  if (!records.length || records.some((record) => (record.payload?.id ?? record.payload?.session_id) !== expectedId)) throw new Error('Invalid session identity')
  const meta = records[0].payload
  if (meta.source === 'subagent' || (meta.source && typeof meta.source === 'object' && 'subagent' in meta.source)) return null
  const cwd = typeof meta.cwd === 'string' && /^(\/|[a-z]:[\\/])/i.test(meta.cwd) ? meta.cwd : null
  return { id: expectedId, path: cwd ? (/^[a-z]:[\\/]$/i.test(cwd) ? cwd : cwd.replace(/[\\/]+$/, '') || '/') : null, timestamp: meta.timestamp }
}

function userText(text: string): string {
  const value = text.trim()
  if (/^(# AGENTS\.md instructions|<environment_context>|<user_instructions>|<turn_aborted>|<subagent_notification>|<permissions instructions>|<collaboration_mode>|<skills_instructions>|<app-context>|<system_reminder>)/i.test(value)) return ''
  return value
}

export function parseSession(reference: SessionReference, snapshot: SessionSnapshot): SessionSummary {
  const id = sessionFileId(reference.path.split('/').at(-1) ?? '')
  if (!id) throw new Error('Invalid session filename')
  const meta = sessionMetadata(snapshot.content, id)
  if (!meta) throw new Error('Subagent session')
  const records = sessionRecords(snapshot.content)
  let createdAt: string | null = null, updatedAt: string | null = null, turnId = ''
  const userMessageKeys = new Set<string>()
  let firstMessage = '', preview = ''
  const addMessage = (userMessageKey: string | null, text: string) => {
    const plain = text.replace(/\s+/g, ' ').trim()
    if (!firstMessage && plain) firstMessage = plain
    preview = plain
    // Agent 提供稳定发送键；缺失键不参与参考计数。 / The Adapter supplies stable send keys; keyless messages are excluded from the reference count.
    if (userMessageKey) userMessageKeys.add(userMessageKey)
  }
  const timestamp = (value: unknown) => {
    const time = typeof value === 'string' ? Date.parse(value) : NaN
    if (!Number.isFinite(time)) return
    const iso = new Date(time).toISOString()
    if (!createdAt || iso < createdAt) createdAt = iso
    if (!updatedAt || iso > updatedAt) updatedAt = iso
  }
  timestamp(meta.timestamp)
  records.forEach((record, index) => {
    timestamp(record.timestamp)
    const payload = record.payload
    if (!payload || typeof payload !== 'object') return
    if (record.type === 'turn_context' || (record.type === 'event_msg' && payload.type === 'task_started')) turnId = typeof payload.turn_id === 'string' ? payload.turn_id : ''
    if (record.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(payload.type)) turnId = ''
    if (record.type === 'event_msg' && payload.type === 'user_message') {
      const text = typeof payload.message === 'string' ? userText(payload.message) : ''
      if (text || payload.images?.length || payload.local_images?.length) addMessage(typeof payload.turn_id === 'string' ? payload.turn_id : turnId || null, text)
    }
    if (record.type !== 'response_item' || payload.type !== 'message' || payload.role !== 'user') return
    const blocks = Array.isArray(payload.content) ? payload.content : []
    const text = blocks.filter((block: RecordValue) => block?.type === 'input_text' && typeof block.text === 'string').map((block: RecordValue) => userText(block.text)).filter(Boolean).join(' ')
    if (!text && !blocks.some((block: RecordValue) => block?.type === 'input_image')) return
    const messageTurnId = payload.internal_chat_message_metadata_passthrough?.turn_id
    addMessage(typeof messageTurnId === 'string' ? messageTurnId : turnId || null, text)
  })
  return { id, reference, checksum: snapshot.checksum, title: (reference.title || firstMessage).slice(0, 160), projectPath: meta.path,
    createdAt, updatedAt, preview: preview.slice(0, 500), userMessageCount: userMessageKeys.size, resumeCommand: `codex resume ${id}` }
}

export function sessionResumeCommand(session: SessionSummary): TerminalCommand {
  if (!session.projectPath || sessionFileId(session.reference.path.split('/').at(-1) ?? '') !== session.id) throw new Error('Invalid session')
  return { cwd: session.projectPath, executable: 'codex', args: ['resume', session.id] }
}
