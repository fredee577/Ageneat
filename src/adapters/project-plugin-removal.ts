import type { ProjectFile, ProjectPlan } from '../contracts/project-write'

export function planProjectPluginRemoval(plan: ProjectPlan, path: string, remove: (file: ProjectFile, identifiers: string[]) => ProjectFile): ProjectPlan {
  const draft = plan.snapshot.input.pluginRemoval
  if (!draft) return plan
  const original = plan.snapshot.files.find(file => file.path === path)
  if (draft.path !== path || !original?.hash || original.hash !== draft.expectedHash) throw { code: 'preconditionFailed', params: { reason: 'previewExpired', path } }
  const identifiers = [...draft.identifiers, ...(draft.retainedIdentifiers ?? [])]
  if (!identifiers.length || new Set(identifiers).size !== identifiers.length) throw { code: 'invalidRequest', params: {} }
  const libraryIdentifiers = new Set(plan.snapshot.resources.filter(resource => resource.kind === 'plugin' && plan.resources.some(reference => reference.resourceId === resource.resourceId)).map(resource => {
    const bytes = resource.files.find(file => file.path === 'resource-meta.json')?.bytes
    return bytes ? JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))).spec?.identifier : undefined
  }))
  if (draft.retainedIdentifiers?.some(identifier => !libraryIdentifiers.has(identifier))) throw { code: 'invalidRequest', params: {} }
  const write = plan.writes.find(write => write.path === path)
  // 与同文件中的 MCP 修改合并；无删除时保留原文。 / Merge shared MCP writes; retain original bytes when nothing is removed.
  const current = { ...original, bytes: write ? write.bytes : original.bytes }
  const file = draft.identifiers.length ? remove(current, draft.identifiers) : current
  if (write) write.bytes = file.bytes
  else plan.writes.push({ path, bytes: file.bytes, ownedKeys: [], trackHash: false })
  return plan
}
