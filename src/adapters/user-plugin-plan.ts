import type { ProjectFile, ProjectPlan } from '../contracts/project-write'

export function planUserPluginChanges(plan: ProjectPlan, path: string, toggle: (file: ProjectFile, identifier: string, enabled: boolean) => ProjectFile): ProjectPlan {
  const draft = plan.snapshot.input.pluginState
  const existing = plan.writes.find(write => write.path === path)
  if (existing) { existing.pluginKeys = undefined; existing.trackHash = false }
  plan.resources = plan.resources.filter(item => !item.resourceId.startsWith('plugin/'))
  if (!draft || !draft.changes.length) return plan
  const original = plan.snapshot.files.find(file => file.path === path)
  if (draft.path !== path || !original?.hash || original.hash !== draft.expectedHash) throw { code: 'preconditionFailed', params: { reason: 'previewExpired', path } }
  if (new Set(draft.changes.map(change => change.identifier)).size !== draft.changes.length) throw { code: 'invalidRequest', params: {} }
  // 合并 MCP 与 Plugin 的同文件修改，只生成一份写入。 / Merge MCP and Plugin edits into one shared-file write.
  let file = { ...original, bytes: existing ? existing.bytes : original.bytes }
  for (const change of draft.changes) file = toggle(file, change.identifier, change.enabled)
  if (existing) existing.bytes = file.bytes
  else plan.writes.push({ path, bytes: file.bytes, ownedKeys: [], trackHash: false })
  return plan
}
