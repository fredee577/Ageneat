export type LocalFileBoundary = 'userScan' | 'sharedSkillSource' | 'ageneatLibrary' | 'ageneatBackup'

export interface LocalFileReference {
  boundary: LocalFileBoundary
  path: string
}
