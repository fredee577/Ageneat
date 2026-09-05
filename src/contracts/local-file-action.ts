export type LocalFileBoundary = 'userScan' | 'ageneatLibrary'

export interface LocalFileReference {
  boundary: LocalFileBoundary
  path: string
}
