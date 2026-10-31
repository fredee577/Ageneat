import type { AutoImportCandidate, AutoImportScan } from '../contracts/project-auto-import'
import type { ProjectFile, ProjectLock } from '../contracts/project-write'
export function discoverProjectImports(scan: AutoImportScan, key: string, decode: (file: ProjectFile) => Record<string, unknown>) {
  const candidates: AutoImportCandidate[] = scan.skills.filter(skill => !scan.lock?.resources.some(r => r.resourceId === `skill/${skill.name}`) && !scan.lock?.outputs.some(o => o.path === skill.path)).filter((skill, index, skills) => skills.findIndex(other => other.name === skill.name) === index).map(skill => ({ ...skill, kind: 'skill', resourceId: `skill/${skill.name}` }))
  const issues = [...scan.issues]
  for (const file of scan.files) {
    let document: Record<string, unknown>
    try { document = decode(file); if (!document || typeof document !== 'object' || Array.isArray(document)) throw Error() }
    catch { issues.push({ kind: 'mcp', path: file.path, reason: 'invalidConfig' }); continue }
    const entries = document[key]
    if (entries === undefined) continue
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) { issues.push({ kind: 'mcp', path: file.path, reason: 'invalidEntries' }); continue }
    for (const [name, value] of Object.entries(entries)) {
      const resourceId = `mcp/${name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().replace(/^-+|-+$/g, '')}`
      if (isManagedMcp(scan.lock, file.path, key, name, resourceId)) continue
      candidates.push({ kind: 'mcp', name, path: file.path, resourceId, ...(!value || typeof value !== 'object' || Array.isArray(value) ? { error: 'invalidEntry' } : {}) })
    }
  }
  return { candidates, issues }
}

export function isManagedMcp(lock: ProjectLock | null | undefined, path: string, key: string, name: string, resourceId: string): boolean {
  return Boolean(lock?.resources.some(resource => resource.resourceId === resourceId) || lock?.outputs.some(output => output.path === path && (output.ownedKeys?.includes(name) || output.entries?.some(entry => entry.resourceId === resourceId || entry.keyPath[0] === key && entry.keyPath[1] === name))))
}
