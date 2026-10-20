import type { ProjectFile, ProjectPlan } from '../contracts/project-write'

export function planProjectPluginRemoval(plan: ProjectPlan, path: string, remove: (file: ProjectFile, identifiers: string[]) => ProjectFile): ProjectPlan {
  const draft = plan.snapshot.input.pluginRemoval
  if (!draft) return plan
  const original = plan.snapshot.files.find(file => file.path === path)
  if (draft.path !== path || !original?.hash || original.hash !== draft.expectedHash) throw { code: 'preconditionFailed', params: { reason: 'previewExpired', path } }
  if (!draft.identifiers.length || new Set(draft.identifiers).size !== draft.identifiers.length) throw { code: 'invalidRequest', params: {} }
  const write = plan.writes.find(write => write.path === path)
  // 与同文件中的 MCP 修改合并，原生条目不进入归属记录。 / Merge shared MCP writes without adopting native entries.
  const file = remove({ ...original, bytes: write ? write.bytes : original.bytes }, draft.identifiers)
  if (write) write.bytes = file.bytes
  else plan.writes.push({ path, bytes: file.bytes, ownedKeys: [], trackHash: false })
  return plan
}
