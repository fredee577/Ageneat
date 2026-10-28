import type { AdapterRegistry } from './ports/adapter-registry'
import type { ProjectSessionServices, SessionGateway, SessionSummary } from '../contracts/project-session'

export function createProjectSessionServices(registry: AdapterRegistry, gateway: SessionGateway, getTerminalId: () => string = () => 'system'): ProjectSessionServices {
  return {
    async load(project) {
      const adapter = registry.get(project.agentId)
      if (!adapter?.parseSession) throw new Error('Unsupported Agent')
      const sessions: SessionSummary[] = []
      let incomplete = project.sessionsIncomplete ?? false
      // 分批读取，避免同时加载所有会话正文。 / Bound concurrent reads; retain only summaries.
      const files = project.sessionFiles ?? []
      for (let start = 0; start < files.length; start += 3) {
        await Promise.all(files.slice(start, start + 3).map(async (file) => {
          const reference = { agentId: project.agentId, path: file.path, ...(file.title ? { title: file.title } : {}) }
          try {
            const session = adapter.parseSession!(reference, await gateway.readSession(reference))
            if (session.id !== file.id || (project.path && session.projectPath !== project.path)) { incomplete = true; return }
            sessions.push(session)
          } catch { incomplete = true }
        }))
      }
      for (const session of sessions) {
        session.actions = adapter.sessionActions?.(session, sessions, incomplete || project.discoveryIncomplete === true) ?? {
          resume: session.projectPath && adapter.sessionResumeCommand ? { kind: 'terminal', command: adapter.sessionResumeCommand(session) } : null,
          delete: adapter.sessionDeleteSupported === true,
        }
        if (session.actions.resume?.kind === 'appLink') session.resumeCommand = `open "${session.actions.resume.url}"`
      }
      return { sessions: sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')), incomplete }
    },
    async resume(session) {
      if (session.actions?.resume === null) throw new Error('Session resume unavailable')
      if (session.actions?.resume?.kind === 'appLink') {
        if (!gateway.openSessionLink) throw new Error('Unsupported session link')
        await gateway.openSessionLink({ reference: session.reference, url: session.actions.resume.url })
        return
      }
      const command = session.actions?.resume?.kind === 'terminal' ? session.actions.resume.command : registry.get(session.reference.agentId)?.sessionResumeCommand?.(session)
      if (!command) throw new Error('Unsupported Agent')
      await gateway.launchSession({ reference: session.reference, command, terminalId: getTerminalId() })
    },
    async startNew(project) {
      if (!project.path) throw new Error('Missing project path')
      await gateway.launchNewProjectSession({ path: project.path, agentId: project.agentId })
    },
    async remove(session) { if (session.actions?.delete === false) throw new Error('Session deletion unavailable'); await gateway.deleteSession({ reference: session.reference, checksum: session.checksum }) },
  }
}
