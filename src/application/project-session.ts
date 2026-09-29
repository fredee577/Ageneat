import type { AdapterRegistry } from './ports/adapter-registry'
import type { ProjectSessionServices, SessionGateway, SessionSummary } from '../contracts/project-session'

export function createProjectSessionServices(registry: AdapterRegistry, gateway: SessionGateway, getTerminalId: () => string = () => 'system'): ProjectSessionServices {
  return {
    async load(project) {
      const adapter = registry.get(project.agentId)
      if (!adapter?.parseSession) throw new Error('Unsupported Agent')
      const sessions: SessionSummary[] = []
      let incomplete = false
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
      return { sessions: sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '')), incomplete }
    },
    async resume(session) {
      const command = registry.get(session.reference.agentId)?.sessionResumeCommand?.(session)
      if (!command) throw new Error('Unsupported Agent')
      await gateway.launchSession({ reference: session.reference, command, terminalId: getTerminalId() })
    },
    async startNew(project) {
      if (!project.path) throw new Error('Missing project path')
      await gateway.launchNewProjectSession({ path: project.path, agentId: project.agentId })
    },
    async remove(session) { await gateway.deleteSession({ reference: session.reference, checksum: session.checksum }) },
  }
}
