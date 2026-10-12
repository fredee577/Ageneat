import { organizeItem } from '../contracts/organize-report'
import type { NativePrepareInstructionOrganizeResult } from '../contracts/instruction-organize'
import type { NativePrepareSkillOrganizeResult } from '../contracts/skill-organize'
import type { NativePrepareResourceOrganizeResult } from '../contracts/resource-organize'

/** 用户选择独立于执行状态；冲突关联项和软链接不可选。 / User choices are independent of execution status; conflict peers and symlinks are ineligible. */
export function userSkipItems(instructions: NativePrepareInstructionOrganizeResult | null, skills: NativePrepareSkillOrganizeResult | null, resources: NativePrepareResourceOrganizeResult | null): ReadonlySet<string> {
  return new Set([
    ...(instructions?.candidates.flatMap((item) => item.agentId && !item.isSymlink ? [organizeItem('instruction', item.agentId, item.originalPath).itemId] : []) ?? []),
    ...(skills?.candidates.filter((item) => item.expectedEntryType === 'directory' && !skills.conflicts.some((conflict) => conflict.candidate.resourceId === item.resourceId || conflict.existingResourceId === item.resourceId))
      .map((item) => organizeItem('skill', item.agentId, item.originalPath).itemId) ?? []),
    ...(resources?.mcps.filter((item) => !resources.conflicts.some((conflict) => resources.mcps.some((peer) => peer.resourceId === item.resourceId && conflict.candidateKey === `mcp:${peer.agentId}:${peer.originalPath}:${peer.name}`)))
      .map((item) => organizeItem('mcp', item.agentId, item.originalPath, item.name).itemId) ?? []),
    ...(resources?.plugins.filter((item) => !resources.conflicts.some((conflict) => conflict.candidateKey === `plugin:${item.agentId}:${item.originalPath}:${item.identifier}`))
      .map((item) => organizeItem('plugin', item.agentId, item.originalPath, item.identifier).itemId) ?? []),
  ])
}

// 保留来源不等于禁止入库；Instruction 跳过整项，其他类别保留来源后仍可入库。 / Retaining sources does not prohibit import; instructions skip entirely, other kinds may still import.
export function applyUserSkips(instructions: NativePrepareInstructionOrganizeResult | null, skills: NativePrepareSkillOrganizeResult | null, resources: NativePrepareResourceOrganizeResult | null, choices: Readonly<Record<string, boolean>>) {
  const eligible = userSkipItems(instructions, skills, resources)
  const selected = (id: string) => eligible.has(id) && choices[id] === true
  return {
    instructions: instructions ? { ...instructions, candidates: instructions.candidates.filter((item) => !item.agentId || !selected(organizeItem('instruction', item.agentId, item.originalPath).itemId)) } : null,
    skills: skills ? { ...skills, candidates: skills.candidates.map((item) => selected(organizeItem('skill', item.agentId, item.originalPath).itemId) ? { ...item, sourceMode: 'copy' as const, removeSource: false } : item) } : null,
    resources: resources ? { ...resources,
      mcps: resources.mcps.map((item) => ({ ...item, userSkip: selected(organizeItem('mcp', item.agentId, item.originalPath, item.name).itemId) })),
      plugins: resources.plugins.map((item) => ({ ...item, userSkip: selected(organizeItem('plugin', item.agentId, item.originalPath, item.identifier).itemId) })),
    } : null,
  }
}
