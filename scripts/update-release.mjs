import { readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const platforms = {
  'aarch64-apple-darwin': 'darwin-aarch64',
  'x86_64-apple-darwin': 'darwin-x86_64',
  'x86_64-pc-windows-msvc': 'windows-x86_64',
}
export function createManifest(version, notes, records, assets, repository, now = new Date().toISOString()) {
  const entries = {}
  for (const record of records) {
    if (!Object.values(platforms).includes(record.platform) || entries[record.platform]) throw new Error('Invalid or duplicate platform')
    if (record.version !== version || !record.signature.trim()) throw new Error('Version or signature mismatch')
    const asset = assets.find(item => item.name === record.filename)
    if (!asset || !Number.isSafeInteger(asset.id) || asset.id <= 0) throw new Error(`Missing asset: ${record.filename}`)
    entries[record.platform] = { signature: record.signature.trim(), url: `https://api.github.com/repos/${repository}/releases/assets/${asset.id}` }
  }
  if (Object.keys(entries).length !== 3) throw new Error('All three build targets are required')
  return { version, notes, pub_date: now, platforms: entries }
}
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])
}
function main() {
  const [command, target] = process.argv.slice(2)
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  const version = config.version
  if (JSON.parse(readFileSync('package.json', 'utf8')).version !== version) throw new Error('Package versions differ')
  const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)?.[1]
  if (cargo !== version) throw new Error('Cargo version differs')
  if (command === 'collect') {
    if (!platforms[target]) throw new Error('Unsupported target')
    const root = `src-tauri/target/${target}/release/bundle`
    const all = files(root)
    const extension = target.includes('windows') ? '.exe' : '.app.tar.gz'
    const signature = all.find(path => path.endsWith(`${extension}.sig`))
    if (!signature) throw new Error('Signed updater package is missing')
    mkdirSync('release-assets', { recursive: true })
    const packagePath = signature.slice(0, -4)
    const filename = `${platforms[target]}-${basename(packagePath)}`
    copyFileSync(packagePath, join('release-assets', filename))
    copyFileSync(signature, join('release-assets', `${filename}.sig`))
    for (const path of all.filter(path => path.endsWith('.dmg'))) copyFileSync(path, join('release-assets', `${platforms[target]}-${basename(path)}`))
    writeFileSync(join('release-assets', `${platforms[target]}.json`), JSON.stringify({ version, platform: platforms[target], filename, signature: readFileSync(signature, 'utf8') }))
  } else if (command === 'manifest') {
    const repository = process.env.GITHUB_REPOSITORY
    if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid repository')
    const tag = `v${version}`
    const releaseId = execFileSync('gh', ['release', 'view', tag, '--repo', repository, '--json', 'databaseId', '--jq', '.databaseId'], { encoding: 'utf8' }).trim()
    if (!/^\d+$/.test(releaseId)) throw new Error('Invalid release ID')
    const release = JSON.parse(execFileSync('gh', ['api', `repos/${repository}/releases/${releaseId}`], { encoding: 'utf8' }))
    if (!release.draft) throw new Error('Only draft releases may be assembled')
    const records = readdirSync('release-assets').filter(name => name.endsWith('.json') && name !== 'latest.json').map(name => JSON.parse(readFileSync(join('release-assets', name), 'utf8')))
    const manifest = createManifest(version, release.body || '', records, release.assets, repository)
    writeFileSync('release-assets/latest.json', JSON.stringify(manifest, null, 2))
  } else throw new Error('Use collect <target> or manifest')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
