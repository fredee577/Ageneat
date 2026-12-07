import { mkdir, writeFile, rename } from 'node:fs/promises'
import { brotliCompressSync, brotliDecompressSync } from 'node:zlib'
import { createHash } from 'node:crypto'

const root = new URL('../src-tauri/resources/models-dev/', import.meta.url)
const source = 'https://models.dev/api.json?type=all'
const response = await fetch(source, { signal: AbortSignal.timeout(60_000) })
if (!response.ok) throw new Error(`Models.dev: HTTP ${response.status}`)
const bytes = Buffer.from(await response.arrayBuffer())
const data = JSON.parse(bytes.toString('utf8'))
if (bytes.length > 50_000_000 || !data.openai?.models || !data.anthropic?.models) throw new Error('模型目录结构无效')
const licenseResponse = await fetch('https://raw.githubusercontent.com/anomalyco/models.dev/dev/LICENSE', { signal: AbortSignal.timeout(30_000) })
if (!licenseResponse.ok) throw new Error('无法获取 Models.dev 许可证')
const license = await licenseResponse.text()
if (!license.includes('MIT License')) throw new Error('许可证发生变化，请核对')
const compressed = brotliCompressSync(bytes)
if (!brotliDecompressSync(compressed).equals(bytes)) throw new Error('压缩校验失败')
const manifest = { source, downloadedAt: new Date().toISOString(), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, compressedBytes: compressed.length, providerCount: Object.keys(data).length }
await mkdir(root, { recursive: true })
// 所有下载和校验完成后替换快照；构建与启动均不依赖联网。 / Replace only after validation; builds and startup stay offline.
for (const [name, body] of [['catalog.json.br', compressed], ['manifest.json', JSON.stringify(manifest, null, 2) + '\n'], ['LICENSE.txt', license]]) {
  await writeFile(new URL(name + '.tmp', root), body)
  await rename(new URL(name + '.tmp', root), new URL(name, root))
}
console.log(JSON.stringify(manifest, null, 2))
