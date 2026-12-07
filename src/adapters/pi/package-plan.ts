import type { ConfigurationScope, ProjectSnapshot, ProjectWrite } from '../../contracts/project-write'
import { document, encode, packages, packageSource, object, extensionEntries, extensionSource } from './project-plugin'

export function planPackages(snapshot: ProjectSnapshot, scope: ConfigurationScope, path: string, writes: Map<string, ProjectWrite>, protectedKinds: readonly string[]): void {
  if (scope === 'user' || protectedKinds.includes('plugin')) return
  const selected = snapshot.resources.filter(resource => resource.kind === 'plugin')
  const owned = snapshot.lock?.outputs.find(output => output.path === path)?.ownedKeys ?? []
  if (!selected.length && !owned.length) return
  const file = snapshot.files.find(file => file.path === path)
  if (!file) throw { code: 'invalidRequest', params: {} }
  const config = document(file)
  const entries = packages(config)
  const retained = snapshot.input.pluginRemoval?.retainedIdentifiers ?? []
  const ids = selected.map(resource => {
    const meta = resource.files.find(file => file.path === 'resource-meta.json')
    if (!meta) throw { code: 'invalidRequest', params: {} }
    const source = object(object(document(meta)).spec).identifier
    if (typeof source !== 'string' || !source) throw { code: 'invalidRequest', params: {} }
    return source
  })
  if (new Set(ids).size !== ids.length) throw { code: 'invalidRequest', params: {} }
  const packageIds = ids.filter(id => !id.startsWith('extension:'))
  const extensionIds = ids.filter(id => id.startsWith('extension:'))
  config.packages = entries.filter(entry => !owned.includes(packageSource(entry)) || packageIds.includes(packageSource(entry)) || retained.includes(packageSource(entry)))
  const next = config.packages as unknown[]
  for (const id of packageIds) if (!next.some(entry => packageSource(entry) === id)) next.push(id)
  if (extensionIds.length || owned.some(id => id.startsWith('extension:'))) {
    const extensions = extensionEntries(config).filter(entry => !owned.includes(`extension:${extensionSource(entry)}`) || ids.includes(`extension:${extensionSource(entry)}`) || retained.includes(`extension:${extensionSource(entry)}`))
    for (const id of extensionIds) if (!extensions.some(entry => extensionSource(entry) === id.slice(10))) extensions.push(id.slice(10))
    config.extensions = extensions
  }
  writes.set(path, { path, bytes: encode(config), ownedKeys: [...new Set([...ids, ...retained])], trackHash: false })
}
