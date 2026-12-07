// 路径型标识只缩短显示，匹配和写入仍使用原值。 / Shorten path identifiers for display only; matching and writes keep the original value.
export function formatResourceIdentifier(identifier: string | undefined): string | undefined {
  if (!identifier) return identifier
  const path = identifier.replace(/^extension:/u, '')
  if (!/^(?:\.{1,2}[\\/]|~[\\/]|[\\/]|[A-Za-z]:[\\/])/u.test(path)) return identifier
  return path.replace(/[\\/]+$/u, '').split(/[\\/]/u).at(-1) || identifier
}
