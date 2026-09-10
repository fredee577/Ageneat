import type { NativeScanRequest } from '../../contracts/native-scan'
import type { NativeSharedSkillScanResult, SharedSkillScanReport } from '../../contracts/shared-skill-source'
import type { AgentBackupPlan } from '../../contracts/backup'
import type { NativePrepareSkillOrganizeRequest, SkillSourceMode } from '../../contracts/skill-organize'

/** 共享来源独立于 Agent，并自行制定其资源整理边界。 / Shared sources are independent from Agents and own their organization boundaries. */
export interface ResourceSourceAdapter {
  readonly sourceId: 'agentsSharedSkills'
  readonly agentId: 'agentsSharedSkills'
  createScanRequest(): NativeScanRequest
  createUserBackupPlan(report: SharedSkillScanReport, sourceMode: SkillSourceMode, skillOriginalPaths?: readonly string[]): AgentBackupPlan
  createSkillOrganizeCandidates(report: SharedSkillScanReport, sourceMode: SkillSourceMode): NativePrepareSkillOrganizeRequest
  interpretScan(result: NativeSharedSkillScanResult): SharedSkillScanReport
}
