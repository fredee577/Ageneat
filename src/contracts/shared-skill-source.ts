import type { NativeDanglingLink, NativeScannedFile } from './native-scan'
import type { ScanSkill } from './scan-result'

export interface NativeSharedSkillScanResult {
  agentsRootAvailable: boolean
  files: NativeScannedFile[]
  danglingLinks?: NativeDanglingLink[]
  skippedPaths: string[]
  symlinkPaths?: string[]
}

export interface SharedSkillScanReport {
  sourceId: 'agentsSharedSkills'
  agentsRootAvailable: boolean
  resources: ScanSkill[]
  skippedPaths: string[]
  symlinkPaths: string[]
}
