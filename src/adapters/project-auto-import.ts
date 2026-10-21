import type { AutoImportCandidate, AutoImportScan } from '../contracts/project-auto-import'
import type { ProjectFile } from '../contracts/project-write'
export function discoverProjectImports(scan: AutoImportScan, key: string, decode: (file: ProjectFile) => Record<string, unknown>) {
  const candidates: AutoImportCandidate[] = scan.skills.filter((skill, index, skills) => skills.findIndex(other => other.name === skill.name) === index).map(skill => ({ ...skill, kind: 'skill', resourceId: `skill/${skill.name}` }))
  const issues = [...scan.issues]
  for (const file of scan.files) {
    let document: Record<string, unknown>
    try { document = decode(file); if (!document || typeof document !== 'object' || Array.isArray(document)) throw Error() }
    catch { issues.push({ kind: 'mcp', path: file.path, reason: 'invalidConfig' }); continue }
    const entries = document[key]
    if (entries === undefined) continue
    if (!entries || typeof entries !== 'object' || Array.isArray(entries)) { issues.push({ kind: 'mcp', path: file.path, reason: 'invalidEntries' }); continue }
    for (const [name, value] of Object.entries(entries)) {
      candidates.push({ kind: 'mcp', name, path: file.path, resourceId: `mcp/${name.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase().replace(/^-+|-+$/g, '')}`, ...(!value || typeof value !== 'object' || Array.isArray(value) ? { error: 'invalidEntry' } : {}) })
    }
  }
  return { candidates, issues }
}
