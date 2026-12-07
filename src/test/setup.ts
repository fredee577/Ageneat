import { readFileSync } from 'node:fs'
import { brotliDecompressSync } from 'node:zlib'
import { installModelsDevCatalog } from '../domain/providers/models'
import { vi } from 'vitest'

// 固定测试系统语言；实际应用仍跟随系统和用户设置。 / Fix the test locale without changing application language selection.
vi.stubGlobal('navigator', { language: 'en-US' })

installModelsDevCatalog(JSON.parse(brotliDecompressSync(readFileSync(new URL('../../src-tauri/resources/models-dev/catalog.json.br', import.meta.url))).toString('utf8')))
