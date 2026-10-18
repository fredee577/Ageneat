import type { AgentId } from '../domain/agent'
import type { ProjectListItem } from './project-discovery'

export interface SessionReference {
  agentId: AgentId
  path: string
  // 仅用于展示，不参与文件定位或执行授权。 / Display hint only; never used for file lookup or authorization.
  title?: string
}
export interface SessionSnapshot { content: string; checksum: string }
export interface TerminalCommand { cwd: string; executable: string; args: string[] }
export interface NewProjectSessionRequest { path: string; agentId: AgentId }
export type SessionResumeAction = { kind: 'terminal'; command: TerminalCommand } | { kind: 'appLink'; url: string }
export interface SessionActions { resume: SessionResumeAction | null; delete: boolean }
export interface SessionSummary {
  origin?: 'desktop' | 'cli' | 'unknown'
  actions?: SessionActions
  id: string
  reference: SessionReference
  checksum: string
  title: string
  projectPath: string | null
  createdAt: string | null
  updatedAt: string | null
  preview: string
  userMessageCount: number
  resumeCommand: string
}
export interface ProjectSessionResult { sessions: SessionSummary[]; incomplete: boolean }
export interface SessionGateway {
  readSession(reference: SessionReference): Promise<SessionSnapshot>
  deleteSession(request: { reference: SessionReference; checksum: string }): Promise<void>
  openSessionLink?(request: { reference: SessionReference; url: string }): Promise<void>
  launchSession(request: { reference: SessionReference; command: TerminalCommand; terminalId: string }): Promise<void>
  launchNewProjectSession(request: NewProjectSessionRequest): Promise<void>
}
export interface ProjectSessionServices {
  load(project: ProjectListItem): Promise<ProjectSessionResult>
  resume(session: SessionSummary): Promise<void>
  startNew(project: ProjectListItem): Promise<void>
  remove(session: SessionSummary): Promise<void>
}
