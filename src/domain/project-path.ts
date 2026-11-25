// 仅识别已知 Windows 路径，不把 POSIX 文件名中的反斜杠当分隔符。 / Recognize Windows paths without treating POSIX backslashes as separators.
function windowsPath(path: string): string | undefined {
  const value = path.replace(/\\/g, '/')
  if (/^\/\/\?\/UNC\/[^/]+\/[^/]+/i.test(value)) return `//${value.slice(8)}`
  if (/^\/\/\?\/[a-z]:\//i.test(value)) return value.slice(4)
  if (/^[a-z]:\//i.test(value) || /^\\\\(?![?.][\\/])[^\\/]+[\\/][^\\/]+/.test(path)) return value
  return undefined
}

export function isAbsoluteProjectPath(path: string): boolean {
  return path.startsWith('/') || windowsPath(path) !== undefined
}

export function trimProjectPath(path: string): string {
  const windows = windowsPath(path)
  if (windows !== undefined) return /^[a-z]:\/+$/i.test(windows) ? path : path.replace(/[\\/]+$/, '')
  return path.replace(/\/+$/, '') || (path.startsWith('/') ? '/' : path)
}

export function projectPathKey(path: string): string {
  const windows = windowsPath(path)
  // 标识不解析链接、不改变目录大小写；原始路径仍用于文件操作。 / Identity preserves directory case and does not resolve links; I/O retains the original path.
  return windows === undefined ? path : trimProjectPath(windows).replace(/^[a-z]:/i, drive => drive.toUpperCase())
}

export function resolveProjectPath(root: string, path: string): string {
  if (isAbsoluteProjectPath(path)) return path
  const base = trimProjectPath(root)
  const separator = base.endsWith('/') || (windowsPath(base) !== undefined && base.endsWith('\\')) ? '' : '/'
  return `${base}${separator}${path}`
}
