import type { ExistingProjectResource, ProjectResourceInspection } from '../contracts/project-existing'
import type { ProjectFile, ProjectPlan } from '../contracts/project-write'
import { isManagedMcp } from './project-auto-import'
import { sameContent } from './configuration-conflicts'

export function existingProjectResources(inspection: ProjectResourceInspection, skillRoots: string[], mcpPath: string, mcpKey: string, decode: (file: ProjectFile) => Record<string, unknown>): ExistingProjectResource[] {
  const result = existingSkills(inspection, skillRoots)
  const ownedNames = new Set(inspection.lock?.outputs.find(o => o.path === mcpPath)?.entries?.map(e => e.keyPath[1]))
  const file = inspection.files.find(f => f.path === mcpPath)
  if (!file?.hash) return result
  const entries = decode(file)[mcpKey]
  if (entries === undefined) return result
  if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw Error('Invalid MCP configuration')
  for (const [name, value] of Object.entries(entries)) {
    if (inspection.unmanagedOnly && isManagedMcp(inspection.lock, mcpPath, mcpKey, name, `mcp/${name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().replace(/^-+|-+$/g, '')}`)) continue
    const library = inspection.resources.find(r => r.kind === 'mcp' && JSON.parse(new TextDecoder().decode(new Uint8Array(r.files[0].bytes ?? []))).name === name)
    const resourceId = library?.resourceId ?? `mcp/${name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().replace(/^-+|-+$/g, '')}`
    if (!library && inspection.resources.some(r => r.resourceId === resourceId)) throw { code: 'preconditionFailed', params: { reason: 'resourceConflict', path: name } }
    if (result.some(r => r.resourceId === resourceId)) throw { code: 'preconditionFailed', params: { reason: 'resourceConflict', path: name } }
    const definition = library ? JSON.parse(new TextDecoder().decode(new Uint8Array(library.files[0].bytes ?? []))).spec?.connection : undefined
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid MCP entry')
    result.push({ kind: 'mcp', name, resourceId, path: mcpPath, expectedHash: file.hash, action: 'retain', managed: ownedNames.has(name), symlink: false, status: !library ? 'notInLibrary' : sameContent(value, definition) ? 'existing' : 'modified' })
  }
  return result
}

export function planExistingResources(plan: ProjectPlan, mcpPath: string, key: string, decode: (file: ProjectFile) => Record<string, unknown>, encode: (value: Record<string, unknown>, original: ProjectFile, name: string) => number[]): ProjectPlan {
  for (const draft of plan.snapshot.input.existingResources ?? []) {
    const original = plan.snapshot.files.find(f => f.path === draft.path)
    if (!original || original.hash !== draft.expectedHash) throw { code: 'preconditionFailed', params: { reason: 'previewExpired', path: draft.path } }
    if (draft.action !== 'remove') continue
    if (draft.kind === 'skill') {
      if (plan.skills.some(s => s.path === draft.path)) throw Error('Duplicate skill action')
      plan.skills.push({ resourceId: null, path: draft.path, replace: true })
    } else {
      if (draft.path !== mcpPath) throw Error('Invalid MCP path')
      let write = plan.writes.find(w => w.path === mcpPath)
      const document = decode({ ...original, bytes: write ? write.bytes : original.bytes })
      const entries = document[key] as Record<string, unknown>
      if (!entries || !Object.hasOwn(entries, draft.name)) throw Error('Missing MCP entry')
      const before = { ...original, bytes: write ? write.bytes : original.bytes }
      delete entries[draft.name]
      if (!write) { write = { path: mcpPath, bytes: null, ownedKeys: [], trackHash: false }; plan.writes.push(write) }
      write.bytes = encode(document, before, draft.name)
    }
  }
  return plan
}

export function existingSkills(inspection: ProjectResourceInspection, skillRoots: string[]): ExistingProjectResource[] {
  const result: ExistingProjectResource[] = []
  const owned = new Set(inspection.lock?.resources.map(r => r.resourceId))
  for (const skillRoot of skillRoots) for (const file of inspection.files.filter(f => f.directory && f.hash && f.path.startsWith(`${skillRoot}/`) && f.path.slice(skillRoot.length + 1).split('/').length === 1)) {
    const name = file.path.slice(skillRoot.length + 1), resourceId = `skill/${name}`
    if (inspection.unmanagedOnly && (owned.has(resourceId) || inspection.lock?.outputs.some(output => output.path === file.path))) continue
    if (result.some(row => row.resourceId === resourceId)) continue
    const library = inspection.resources.find(r => r.resourceId === resourceId)
    result.push({ kind: 'skill', linkedToLibrary: inspection.libraryLinkedSkills?.includes(file.path) ?? false, skillMetrics: inspection.skillMetrics?.[file.path], name, resourceId, path: file.path, expectedHash: file.hash!, contentHash: file.contentHash, action: 'retain', managed: owned.has(resourceId), target: file.directTarget, directlyLinkedToLibrary: Boolean(file.directTarget && file.directTarget === library?.files[0]?.path), symlink: Boolean(file.target), status: !library ? 'notInLibrary' : file.contentHash === library.files[0]?.hash ? 'existing' : 'modified' })
  }
  return result
}
