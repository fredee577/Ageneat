export type LocalFileBoundary = 'userScan' | 'sharedSkillSource' | 'ageneatLibrary' | 'ageneatBackup' | 'projectFolder'

export interface LocalFileReference {
  boundary: LocalFileBoundary
  path: string
}
