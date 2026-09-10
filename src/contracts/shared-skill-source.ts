import type { NativeScannedFile } from './native-scan'
import type { ScanSkill } from './scan-result'

export interface NativeSharedSkillScanResult {
  agentsRootAvailable: boolean
  files: NativeScannedFile[]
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
