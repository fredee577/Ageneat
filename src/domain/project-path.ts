export function isAbsoluteProjectPath(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\/?]+[\\/][^\\/]+/.test(path)
}

export function projectPathKey(path: string): string {
  // 只统一 Windows 分隔符和盘符，不合并可能区分大小写的目录。 / Normalize Windows separators and drive letters, preserving directory case.
  if (/^[a-z]:[\\/]/i.test(path) || path.startsWith('\\\\')) {
    return path.replace(/\\/g, '/').replace(/^[a-z]:/i, drive => drive.toUpperCase()).replace(/\/+$/, '')
  }
  return path
}
