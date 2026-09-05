export interface NativeScanRequest {
  relativePaths: string[]
}

export interface NativeScannedFile {
  content: string | null
  resolvedPath: string
  sizeBytes: number
  sourcePath: string
}

export interface NativeScanResult {
  files: NativeScannedFile[]
  skippedPaths: string[]
}
