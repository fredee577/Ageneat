import type { AgentId } from '../domain/agent'
export interface AutoRelinkCandidate { name: string; path: string; expectedTarget: string; expectedLink: string }
export interface RelinkedSkill { directTarget?: string; path: string; target: string; resolvedPath: string; linkTarget: string }
export interface AutoRelinkRequest { path: string; agentId: AgentId; userScope: boolean; candidates: AutoRelinkCandidate[] }
