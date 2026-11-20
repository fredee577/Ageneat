import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createManifest } from './update-release.mjs'
const records = ['darwin-aarch64', 'darwin-x86_64', 'windows-x86_64'].map((platform, i) => ({ platform, filename: `${i}.zip`, signature: 'signature', version: '0.2.0' }))
const assets = records.map((r, i) => ({ name: r.filename, id: i + 1 }))
test('private assets use authenticated API URLs', () => {
  const manifest = createManifest('0.2.0', 'notes', records, assets, 'fredee577/Ageneat')
  assert.equal(manifest.platforms['windows-x86_64'].url, 'https://api.github.com/repos/fredee577/Ageneat/releases/assets/3')
})
test('missing targets, signatures, assets and mismatched versions cannot be published', () => {
  assert.throws(() => createManifest('0.2.0', '', records.slice(1), assets, 'x/y'))
  assert.throws(() => createManifest('0.2.0', '', records, assets.slice(1), 'x/y'))
  assert.throws(() => createManifest('0.3.0', '', records, assets, 'x/y'))
  assert.throws(() => createManifest('0.2.0', '', records.map(r => ({ ...r, signature: '' })), assets, 'x/y'))
})
