// 仅共用扫描展示字段的既有解析口径，不替代 Rust 入库校验或扩展 YAML 支持。 / Share existing scan display parsing, not Rust import validation or full YAML support.
export function skillDescription(content: string | null): string | null {
  const frontmatter = content?.match(/^---\s*\r?\n([\s\S]*?)\r?\n---/u)?.[1]
  const value = frontmatter?.match(/^description:\s*["']?(.+?)["']?\s*$/mu)?.[1]
  return value?.trim() || null
}
