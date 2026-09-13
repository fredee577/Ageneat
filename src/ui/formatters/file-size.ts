/** 统一以 KB 起始显示文件字节数，原始数据仍保留 bytes。 / Present file sizes from KB while source data stays in bytes. */
export function formatFileSize(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  if (safeBytes < 1024 * 1024) return `${(safeBytes / 1024).toFixed(1)} KB`
  return `${(safeBytes / 1024 / 1024).toFixed(1)} MB`
}
