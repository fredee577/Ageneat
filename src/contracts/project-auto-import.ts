import type { AgentId } from '../domain/agent'
import type { ProjectFile, ProjectLock } from './project-write'
export interface AutoImportIssue { kind: 'skill' | 'mcp' | 'project' | 'library'; path: string; reason: string }
export interface AutoImportCandidate { kind: 'skill' | 'mcp'; name: string; path: string; resourceId: string; target?: string; error?: string }
export interface AutoImportScan { directTargets?: Record<string, string>; linkTargets?: Record<string, string>; skillDirectory?: string; directoryExists?: boolean; resolvedPaths?: Record<string, string>; lock?: ProjectLock | null; skills: Array<{ name: string; path: string; target?: string; error?: string }>; files: ProjectFile[]; issues: AutoImportIssue[] }
export interface AutoImportRequest { path: string; agentId: AgentId; skillRoot: string; mcpPaths: string[] }
export interface AutoImportRow extends AutoImportCandidate { directTarget?: string; status?: 'notInLibrary' | 'importing' | 'added' | 'failed' }
export interface AutoImportView { rows: AutoImportRow[]; issues: AutoImportIssue[] }
