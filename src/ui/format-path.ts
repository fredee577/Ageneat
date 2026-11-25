// 只格式化展示，不用于标识、比较、读写或定位参数。 / Display only; never use this for identity, comparison, I/O or reveal arguments.
export function formatPath(path: string | null | undefined): string {
  if (!path) return ''
  const windows = path.replace(/\//g, '\\')
  if (/^\\\\\?\\UNC\\[^\\]+\\[^\\]+/i.test(windows)) return `\\\\${windows.slice(8)}`
  if (/^\\\\\?\\[a-z]:\\/i.test(windows)) return windows.slice(4)
  if (/^[a-z]:\\/i.test(windows) || /^\\\\(?![?.]\\)[^\\]+\\[^\\]+/.test(path)) return windows
  return path
}

