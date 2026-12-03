// 扫描与 Rust 共用块描述语义；展示去除首尾空白，不替代入库安全校验。 / Match Rust block-description semantics; trim display text without replacing import validation.
export function skillDescription(content: string | null): string | null {
  const frontmatter = content?.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/u)?.[1]
  if (!frontmatter) return null
  const lines = frontmatter.split(/\r?\n/u)
  const index = lines.findIndex(line => line.startsWith('description:'))
  if (index < 0) return null
  const raw = lines[index].slice('description:'.length).trim()
  const marker = raw.split(/\s/u)[0]
  if (!['|', '>', '|-', '>-', '|+', '>+'].includes(marker)) return raw.replace(/^["']|["']$/gu, '').trim() || null
  let indent: number | undefined
  const block: string[] = []
  for (const line of lines.slice(index + 1)) {
    if (!line.trim()) { block.push(''); continue }
    const spaces = line.length - line.replace(/^ */u, '').length
    indent ??= spaces
    if (!indent || spaces < indent) break
    block.push(line.slice(indent))
  }
  let value = ''
  block.forEach((line, index) => {
    value += line
    const next = block[index + 1]
    if (next === undefined) return
    if (!marker.startsWith('>') || line.startsWith(' ') || next.startsWith(' ')) value += '\n'
    else if (line && next) value += ' '
    else if (!next) value += '\n'
  })
  return value.trim() || null
}
