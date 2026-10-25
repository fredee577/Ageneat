// 仅用于链接着色，不参与纳管或写入校验；按链接目标路径判断，不追踪二次链接。
// Display only: classify the target path without following another symlink or authorizing writes.
export function isLibraryLinkTarget(target: string): boolean {
  const segments: string[] = []
  for (const part of target.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..' && segments.length && segments.at(-1) !== '..') segments.pop()
    else segments.push(part)
  }
  return segments.some((part, index) => part === '.ageneat' && segments[index + 1] === 'library')
}
