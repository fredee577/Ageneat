const normalize = (path: string) => path.replaceAll('\\', '/')
export function userPath(path: string): string | null {
  const value = normalize(path), index = value.indexOf('/.pi/agent/')
  return index < 0 ? value.startsWith('.pi/agent/') ? value : null : value.slice(index + 1)
}
export function packagePath(source: string): string | null {
  if (normalize(source).split('/').some(part => part === '..') || source.includes('\\')) return null
  if (source.startsWith('npm:')) {
    const name = source.slice(4).replace(/(?!^)@[^/]*$/u, '')
    return /^(?:@[\w.-]+\/)?[\w.-]+$/u.test(name) ? `.pi/agent/npm/node_modules/${name}` : null
  }
  const git = source.replace(/^git:/u, '').replace(/^https?:\/\//u, '').replace(/^git@([^:]+):/u, '$1/').replace(/@[^/]+$/u, '').replace(/\.git$/u, '')
  if (/^[\w.-]+\.[\w.-]+\/[\w.-]+\/[\w.-]+$/u.test(git)) return `.pi/agent/git/${git}`
  if (source.startsWith('./')) return `.pi/agent/${source.slice(2)}`
  if (source.startsWith('~/')) return source.slice(2).startsWith('.pi/agent/') ? source.slice(2) : null
  return userPath(source) ?? (!/^(?:[a-z]+:|\/)/iu.test(source) && !source.split('/').includes('..') ? `.pi/agent/${source}` : null)
}
