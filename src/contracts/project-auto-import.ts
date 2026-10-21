import type { AgentId } from '../domain/agent'
import type { ProjectFile } from './project-write'
export interface AutoImportIssue { kind: 'skill' | 'mcp' | 'project' | 'library'; path: string; reason: string }
export interface AutoImportCandidate { kind: 'skill' | 'mcp'; name: string; path: string; resourceId: string; error?: string }
export interface AutoImportScan { skills: Array<{ name: string; path: string; error?: string }>; files: ProjectFile[]; issues: AutoImportIssue[] }
export interface AutoImportRequest { path: string; agentId: AgentId; skillRoot: string; mcpPaths: string[] }
export interface AutoImportRow extends AutoImportCandidate { status?: 'notInLibrary' | 'importing' | 'added' | 'failed' }
export interface AutoImportView { rows: AutoImportRow[]; issues: AutoImportIssue[] }
