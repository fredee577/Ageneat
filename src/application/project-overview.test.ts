import { createProjectModifiedCache } from './project-modified-cache'
import { describe, expect, it, vi } from 'vitest'
import type { ProjectListItem } from '../contracts/project-discovery'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { ProjectLibraryServices } from './project-library'
import { loadProjectOverview, refreshProjectResources } from './project-overview'

const resource = (id: string, kind: LibraryResource['kind']): LibraryResource => ({ id, kind, name: id, description: '', path: id, tags: [], estimatedTokens: 0 })
const claudePreset = { ...resource('preset/initial-claude', 'preset'), preset: { resourceId: 'preset/initial-claude', type: 'preset' as const, name: 'Previous setup · Claude', agentId: 'claude' as const, resources: [{ resourceId: 'instruction/base', order: 0 }] } }
const catalog: LibraryCatalog = { resources: [resource('instruction/base', 'instruction'), claudePreset], unavailableCount: 0 }
const unmanaged: ProjectListItem = { id: 'project', agentId: 'claude', name: 'project', path: '/project', source: 'fixture', sessionIds: [], sessionCount: 1 }

function services(folder: Awaited<ReturnType<ProjectLibraryServices['prepareFolder']>>) {
  return {
    showModifiedStatusInOverview: true,
    loadInstructionOverview: vi.fn(async () => ({ ok: true as const, value: [] as LibraryResource[] })),
    loadResources: vi.fn(async () => ({ ok: true as const, value: catalog })),
    prepareFolder: vi.fn(async () => folder),
  }
}

describe('项目概览数据', () => {
  it('未管理项目保留完整预设目录供 Fast Preset 选择', async () => {
    const projectServices = services({ ok: true, value: null })
    const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
    expect(result).toMatchObject({ ok: true, value: { resources: [], catalog } })
    expect(result.ok && result.value.catalog.resources).toContainEqual(claudePreset)
    expect(projectServices.prepareFolder).not.toHaveBeenCalled()
  })

  it('已管理项目不再展示 Lock 中的 Instruction', async () => {
    const projectServices = services({ ok: true, value: { path: '/project', selection: [catalog.resources[0]], skippedCount: 0, gitIgnoreMode: null } })
    const result = await loadProjectOverview({ ...unmanaged, managed: true }, projectServices as unknown as ProjectLibraryServices)
    expect(result).toMatchObject({ ok: true, value: { resources: [] } })
    expect(projectServices.prepareFolder).toHaveBeenCalledWith('/project', 'claude', catalog, true)
  })


})

it('无 Lock 项目也展示实际文件的空状态', async () => {
  const projectServices = services({ ok: true, value: null })
  projectServices.loadInstructionOverview.mockResolvedValue({ ok: true, value: [{ ...resource('nativeInstruction/CLAUDE.md', 'instruction'), instructionFile: { empty: true } }] })
  const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
  expect(result).toMatchObject({ok:true,value:{resources:[{instructionFile:{empty:true}}]}})
})


it('读取失败不伪装为文件缺失', async () => {
  const projectServices = services({ ok: true, value: null })
  const failure = { ok: false as const, error: { code: 'operationFailed' as const, params: {} } }
  const result = await loadProjectOverview(unmanaged, { ...projectServices, loadInstructionOverview: async () => failure } as unknown as ProjectLibraryServices)
  expect(result).toEqual(failure)
})

it('自动纳管成功后读取新 lock，并返回状态刷新信号', async () => {
  const projectServices = { ...services({ ok: true, value: null }), autoManage: vi.fn(async () => ({ ok: true as const, value: 1 })) }
  const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
  expect(result).toMatchObject({ ok: true, value: { managedChanged: true } })
  expect(projectServices.prepareFolder).toHaveBeenCalled()
})
it('自动管理失败仍显示原有项目概览', async () => {
  const projectServices = { ...services({ ok: true, value: null }), autoManage: vi.fn(async () => ({ ok: false as const, error: { code: 'preconditionFailed' as const, params: {} } })) }
  const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
  expect(result).toMatchObject({ ok: true, value: { managedChanged: false, managementError: { code: 'preconditionFailed' } } })
})

it('复用纳管成功结果时，已更新管理状态的项目不再次请求列表刷新', async () => {
  const projectServices = { ...services({ ok: true, value: null }), autoManage: vi.fn(async () => ({ ok: true as const, value: 1 })) }
  const result = await loadProjectOverview({ ...unmanaged, managed: true }, projectServices as unknown as ProjectLibraryServices)
  expect(result).toMatchObject({ ok: true, value: { managedChanged: false } })
  expect(projectServices.prepareFolder).toHaveBeenCalled()
})

it.each([false, true])('展示未纳管的 Library 差异，不将其误标为 Lock 资源：managed=%s', async managed => {
  const nativeSkill = { ...resource('skill/demo', 'skill'), name: 'Library title' }
  const projectServices = {
    ...services({ ok: true, value: null }),
    loadResources: async () => ({ ok: true as const, value: { ...catalog, resources: [...catalog.resources, nativeSkill] } }),
    loadExistingProjectResources: async () => ({ ok: true as const, value: [
      { kind: 'skill' as const, name: 'demo', resourceId: 'skill/demo', path: '.claude/skills/demo', expectedHash: 'hash', status: 'modified' as const, managed: false, symlink: true, target: '/external/demo', action: 'retain' as const },
      { kind: 'skill' as const, name: 'owned', resourceId: 'skill/owned', path: '.claude/skills/owned', expectedHash: 'hash', status: 'modified' as const, managed: true, symlink: false, action: 'retain' as const },
    ] }),
  }
  const result = await loadProjectOverview({ ...unmanaged, managed }, projectServices as unknown as ProjectLibraryServices)
  expect(result).toMatchObject({ ok: true, value: { modifiedResources: [{ id: 'skill/demo', name: 'demo', modified: true, previewPath: '.claude/skills/demo', previewTarget: '/external/demo', skillMode: 'symlink' }] } })
  expect(result.ok && result.value.modifiedResources).toHaveLength(1)
})

it('MCP 内容差异显示 Modified，内容相同和未入库项不误标', async () => {
  const entries = ['modified', 'existing', 'notInLibrary'] as const
  const projectServices = {
    ...services({ ok: true, value: null }),
    loadResources: async () => ({ ok: true as const, value: { ...catalog, resources: entries.map(name => resource(`mcp/${name}`, 'mcp')) } }),
    loadExistingProjectResources: async () => ({ ok: true as const, value: entries.map(status => ({ kind: 'mcp' as const, name: status, resourceId: `mcp/${status}`, path: '.mcp.json', expectedHash: 'hash', status, managed: false, symlink: false, action: 'retain' as const })) }),
  }
  const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
  expect(result.ok && result.value.modifiedResources?.map(resource => resource.id)).toEqual(['mcp/modified'])
})

it('同轮切换只检测一次 Modified，原生 Instruction 与 Plugin 仍重新读取', async () => {
  const projectServices = {
    ...services({ ok: true, value: null }),
    modifiedCache: createProjectModifiedCache(),
    loadExistingProjectResources: vi.fn(async () => ({ ok: true as const, value: [] })),
    loadProjectPlugins: vi.fn(async () => ({ ok: true as const, value: [] })),
  }
  const service = projectServices as unknown as ProjectLibraryServices
  const project = { ...unmanaged, managed: true }
  await Promise.all([loadProjectOverview(project, service), loadProjectOverview(project, service)])
  await loadProjectOverview({ ...project, path: '/other' }, service)
  await loadProjectOverview(project, service)
  expect(projectServices.loadExistingProjectResources).toHaveBeenCalledTimes(2)
  expect(projectServices.prepareFolder).toHaveBeenCalledTimes(2)
  expect(projectServices.loadProjectPlugins).toHaveBeenCalledTimes(4)
  projectServices.modifiedCache.invalidate('/project', 'claude')
  await loadProjectOverview(project, service)
  expect(projectServices.loadExistingProjectResources).toHaveBeenCalledTimes(3)
  projectServices.modifiedCache.invalidate()
  await loadProjectOverview(project, service)
  expect(projectServices.loadExistingProjectResources).toHaveBeenCalledTimes(4)
})


it('关闭 Overview 检测时不扫描未纳管资源，也不读取旧检测缓存', async () => {
  const modifiedCache = createProjectModifiedCache()
  await modifiedCache.read('/project', 'claude', async () => ({ ok: true, value: { resources: [], modifiedResources: [resource('skill/stale', 'skill')] } }))
  const projectServices = { ...services({ ok: true, value: null }), showModifiedStatusInOverview: false, modifiedCache, loadExistingProjectResources: vi.fn(), autoManage: vi.fn(async () => ({ ok: true as const, value: 0 })) }
  const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
  expect(result).toMatchObject({ ok: true, value: { modifiedResources: [] } })
  expect(projectServices.loadExistingProjectResources).not.toHaveBeenCalled()
  expect(projectServices.autoManage).toHaveBeenCalledOnce()
})

it('独立轻量发现不依赖自动开关，关闭 Modified 时不准备完整快照', async () => {
  const calls: string[] = []
  const native = { id: 'skill/native', name: 'native', kind: 'skill', path: '.claude/skills/native', tags: [], description: '', estimatedTokens: 0, discovery: { managed: false, status: 'notInLibrary' } }
  const services = {
    discovery: { withMetrics: async (_path: string, _agent: string, rows: unknown[]) => { calls.push('metrics'); return rows }, scan: async () => { calls.push('discover'); return { ok: true, value: {} } }, load: async () => { calls.push('ownership'); return { ok: true, value: [native] } } },
    autoImport: { run: async () => { calls.push('import') } },
    autoManage: async () => { calls.push('manage'); return { ok: true, value: 0 } },
    loadResources: async () => ({ ok: true, value: { resources: [], unavailableCount: 0 } }),
    prepareFolder: vi.fn(), loadExistingProjectResources: vi.fn(),
  }
  const result = await loadProjectOverview(unmanaged, services as unknown as ProjectLibraryServices)
  expect(result.ok && result.value.resources).toEqual([native])
  expect(calls).toEqual(['discover', 'import', 'manage', 'ownership', 'metrics'])
  expect(services.prepareFolder).not.toHaveBeenCalled()
  expect(services.loadExistingProjectResources).not.toHaveBeenCalled()
})

it('Library 与 Lock 比较复用本次 inspection，关闭 Modified 不采集', async () => {
  const inspection = { lock: null, files: [], resources: [] }
  const loadExistingProjectInspection = vi.fn(async () => ({ ok: true as const, value: { rows: [], inspection } }))
  const loadExistingProjectResources = vi.fn()
  const projectServices = { ...services({ ok: true, value: null }), loadExistingProjectInspection, loadExistingProjectResources }
  await loadProjectOverview({ ...unmanaged, managed: true }, projectServices as unknown as ProjectLibraryServices)
  expect(loadExistingProjectInspection).toHaveBeenCalledOnce()
  expect(loadExistingProjectResources).not.toHaveBeenCalled()
  expect(projectServices.prepareFolder).toHaveBeenCalledWith('/project', 'claude', catalog, true, inspection)
  loadExistingProjectInspection.mockClear()
  await loadProjectOverview({ ...unmanaged, managed: true }, { ...projectServices, showModifiedStatusInOverview: false } as unknown as ProjectLibraryServices)
  expect(loadExistingProjectInspection).not.toHaveBeenCalled()
})

it('MCP 保存后重新比对 Lock，恢复原内容时移除 Modified，不重新执行导入或纳管', async () => {
  const project = { ...unmanaged, managed: true }
  const mcp = resource('mcp/demo', 'mcp')
  const base = services({ ok: true, value: { path: '/project', selection: [{ ...mcp, modified: true }], skippedCount: 0, gitIgnoreMode: null } })
  const svc = { ...base, modifiedCache: createProjectModifiedCache(), autoImport: { run: vi.fn() }, autoManage: vi.fn() }
  const gateway = svc as unknown as ProjectLibraryServices
  expect(await loadProjectOverview(project, gateway)).toMatchObject({ value: { resources: [{ modified: true }] } })
  base.prepareFolder.mockResolvedValue({ ok: true, value: { path: '/project', selection: [{ ...mcp, modified: false }], skippedCount: 0, gitIgnoreMode: null } })
  expect(await refreshProjectResources(project, gateway)).toMatchObject({ value: { resources: [{ modified: false }] } })
  expect(svc.autoImport.run).toHaveBeenCalledTimes(1)
  expect(svc.autoManage).toHaveBeenCalledTimes(1)
})
