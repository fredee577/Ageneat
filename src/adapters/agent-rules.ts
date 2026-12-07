import boundaries from './agent-boundaries.json'

// 目录事实唯一来自边界声明；读取范围与默认写入目标保持独立。 / Paths come from boundary declarations; read scope and default write targets stay separate.
export const claudeRules = boundaries.claude
export const piRules = boundaries.piAgent
export const codexRules = boundaries.codex
export const sharedSkillRules = boundaries.agentsSharedSkills

export function escapePathPattern(path: string): string {
  return path.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

export function pathSuffixPattern(path: string, suffix = ''): RegExp {
  return new RegExp(`/${escapePathPattern(path)}${suffix}$`, 'u')
}

export function skillEntryRoot(path: string, root: string): string | null {
  if (!path.startsWith(`${root}/`)) return null
  const name = path.slice(root.length + 1).split('/')[0]
  return name ? `${root}/${name}` : null
}
