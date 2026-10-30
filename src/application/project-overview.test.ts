import { describe, expect, it, vi } from 'vitest'
import type { ProjectListItem } from '../contracts/project-discovery'
import type { LibraryCatalog, LibraryResource } from '../contracts/library'
import type { ProjectLibraryServices } from './project-library'
import { loadProjectOverview } from './project-overview'

const resource = (id: string, kind: LibraryResource['kind']): LibraryResource => ({ id, kind, name: id, description: '', path: id, tags: [], estimatedTokens: 0 })
const claudePreset = { ...resource('preset/initial-claude', 'preset'), preset: { resourceId: 'preset/initial-claude', type: 'preset' as const, name: 'Previous setup · Claude', agentId: 'claude' as const, resources: [{ resourceId: 'instruction/base', order: 0 }] } }
const catalog: LibraryCatalog = { resources: [resource('instruction/base', 'instruction'), claudePreset], unavailableCount: 0 }
const unmanaged: ProjectListItem = { id: 'project', agentId: 'claude', name: 'project', path: '/project', source: 'fixture', sessionIds: [], sessionCount: 1 }

function services(folder: Awaited<ReturnType<ProjectLibraryServices['prepareFolder']>>) {
  return {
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
