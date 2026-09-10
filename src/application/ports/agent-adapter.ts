import type { AgentId, AgentSupportStatus } from '../../domain/agent'
import type { NativeScanRequest, NativeScanResult } from '../../contracts/native-scan'
import type { ScanReport, ScanResourceKind } from '../../contracts/scan-result'
import type { AgentBackupPlan } from '../../contracts/backup'
import type { InstructionConflictDecision, NativeInstructionOrganizeRequest, NativePrepareInstructionOrganizeRequest, NativePrepareInstructionOrganizeResult } from '../../contracts/instruction-organize'
import type { NativeOrganizeSkillsRequest, NativePrepareSkillOrganizeRequest, NativePrepareSkillOrganizeResult, SkillConflictDecision, SkillSourceMode } from '../../contracts/skill-organize'

export interface AgentAdapter {
  readonly agentId: AgentId
  readonly supportStatus: AgentSupportStatus
  createUserScanRequest(kind: ScanResourceKind): NativeScanRequest
  createUserBackupPlan(report: ScanReport, selectedKinds: readonly ScanResourceKind[], skillOriginalPaths?: readonly string[], instructionOriginalPaths?: readonly string[]): AgentBackupPlan
  createInstructionOrganizeRequest(report: ScanReport, backupId: string, prepared: NativePrepareInstructionOrganizeResult, decisions: readonly InstructionConflictDecision[]): NativeInstructionOrganizeRequest
  createInstructionOrganizePreparationRequest(report: ScanReport): NativePrepareInstructionOrganizeRequest
  createSkillOrganizeCandidates(report: ScanReport, sourceMode: SkillSourceMode): NativePrepareSkillOrganizeRequest
  createSkillOrganizeRequest(prepared: NativePrepareSkillOrganizeResult, backupId: string, decisions: readonly SkillConflictDecision[]): NativeOrganizeSkillsRequest
  createFollowUpUserScanRequest?(kind: ScanResourceKind, result: NativeScanResult): NativeScanRequest | null
  interpretUserScan(kind: ScanResourceKind, result: NativeScanResult): ScanReport
}
