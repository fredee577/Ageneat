import { expect, it, vi } from 'vitest'
import { createResourceDiscovery, overlayDiscoveredResources } from './resource-discovery'
import { createAdapterRegistry } from '../app/adapter-registry'
import type { AutoImportScan } from '../contracts/project-auto-import'
import type { ProjectLock } from '../contracts/project-write'

function fixture() {
  const scan: AutoImportScan = { directTargets: { '.claude/skills/linked': '/shared/linked' }, skills: [
    { name: 'local', path: '.claude/skills/local' },
    { name: 'linked', path: '.claude/skills/linked', target: '/external/linked' },
    { name: 'broken', path: '.claude/skills/broken', error: 'sourceMissing' },
  ], files: [{ path: '.mcp.json', bytes: [...new TextEncoder().encode('{"mcpServers":{"demo":{"command":"demo"},"invalid":null}}')], hash: null }], issues: [] }
  const gateway = {
    scan: vi.fn(async (_request: unknown, lockOnly?: boolean) => ({ ok: true as const, value: lockOnly ? { ...scan, skills: [], files: [] } : scan })),
    readMetrics: vi.fn(async () => ({ ok: true as const, value: { '.claude/skills/local': { skillTotalBytes: 120, preloadBytes: 20 }, '.claude/skills/linked': { preloadBytes: 24 } } })),
    readLibrary: vi.fn(async () => ({ ok: true as const, value: { resources: [{ id: 'skill/linked' } as import('../contracts/library').LibraryResource], unavailableCount: 0 } })),
  }
  const adapter = createAdapterRegistry().get('claude')!
  const service = createResourceDiscovery(gateway, () => ({ paths: adapter.projectImportPaths!, discover: adapter.discoverProjectImports!.bind(adapter) }))
  return { service, gateway, scan }
}
it('无需自动功能即可发现实体、外部链接及实际 MCP；不可读取项静默过滤', async () => {
  const { service } = fixture()
  const result = await service.load('/project', 'claude')
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.value.map(row => row.id)).toEqual(['skill/local', 'skill/linked', 'mcp/demo'])
  expect(result.value[0].discovery).toMatchObject({ managed: false, status: 'notInLibrary' })
  expect(result.value[1]).toMatchObject({ skillMode: 'symlink', previewTarget: '/shared/linked', discovery: { managed: false, status: 'inLibrary' } })
  expect(result.value.every(row => !row.skillMetrics && row.modified === undefined)).toBe(true)
})
it('同轮合并扫描；纳管后只刷新所有权，显式刷新才重新发现', async () => {
  const { service, gateway, scan } = fixture()
  await Promise.all([service.load('/project', 'claude'), service.load('/project', 'claude')])
  scan.lock = { resources: [{ resourceId: 'skill/local' }], outputs: [] } as unknown as ProjectLock
  const result = await service.load('/project', 'claude')
  expect(result.ok && result.value[0].discovery?.managed).toBe(true)
  expect(gateway.scan.mock.calls.filter(call => !call[1])).toHaveLength(1)
  service.invalidate('/project', 'claude')
  await service.load('/project', 'claude')
  expect(gateway.scan.mock.calls.filter(call => !call[1])).toHaveLength(2)
})
it('过滤失效 Lock 项，差异叠加不改变发现身份', async () => {
  const { service } = fixture()
  const found = await service.load('/project', 'claude')
  if (!found.ok) throw Error()
  const result = overlayDiscoveredResources(found.value, [{ ...found.value[0], modified: true }, { ...found.value[0], id: 'skill/missing' }])
  expect(result).toHaveLength(3)
  expect(result[0]).toMatchObject({ modified: true, discovery: { managed: false } })
})

it('展示统计独立读取，同轮并发复用，刷新和重连后失效', async () => {
  const { service, gateway } = fixture()
  const found = await service.load('/project', 'claude')
  if (!found.ok) throw Error()
  expect(gateway.readMetrics).not.toHaveBeenCalled()
  const [rows] = await Promise.all([service.withMetrics('/project', 'claude', found.value), service.withMetrics('/project', 'claude', found.value)])
  expect(rows[0].skillDisplayMetrics).toEqual({ skillTotalBytes: 120, preloadBytes: 20 })
  expect(rows[1].skillDisplayMetrics).toEqual({ preloadBytes: 24 })
  expect(gateway.readMetrics).toHaveBeenCalledTimes(1)
  service.invalidate('/project', 'claude')
  await service.load('/project', 'claude')
  await service.withMetrics('/project', 'claude', found.value)
  expect(gateway.readMetrics).toHaveBeenCalledTimes(2)
  await service.updateLinks('/project', 'claude', [{ path: '.claude/skills/linked', target: '/new', resolvedPath: '/new', linkTarget: '/new' }])
  await service.withMetrics('/project', 'claude', found.value)
  expect(gateway.readMetrics).toHaveBeenCalledTimes(3)
})

it('统计失败不阻断发现结果，失败结果在刷新前复用', async () => {
  const { service, gateway } = fixture()
  const found = await service.load('/project', 'claude')
  if (!found.ok) throw Error()
  gateway.readMetrics.mockRejectedValue(new Error('unavailable'))
  const rows = await service.withMetrics('/project', 'claude', found.value)
  expect(rows.map(row => row.id)).toEqual(found.value.map(row => row.id))
  expect(rows.every(row => !row.skillDisplayMetrics)).toBe(true)
  await service.withMetrics('/project', 'claude', found.value)
  expect(gateway.readMetrics).toHaveBeenCalledOnce()
})
