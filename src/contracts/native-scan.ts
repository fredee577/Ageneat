export interface NativeScanRequest {
  /** 仅读取每个绝对路径所指向的单个文件，不递归目录。 */
  exactFilePaths?: string[]
  relativePaths: string[]
}

export interface NativeScannedFile {
  content: string | null
  resolvedPath: string
  sizeBytes: number
  sourcePath: string
}

export interface NativeScanResult {
  /** Claude 用户配置根目录是否存在且可作为目录读取。 */
  claudeRootAvailable: boolean
  files: NativeScannedFile[]
  skippedPaths: string[]
}
