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
    loadResources: vi.fn(async () => ({ ok: true as const, value: catalog })),
    prepareFolder: vi.fn(async () => folder),
  }
}

describe('项目概览数据', () => {
  it('未管理项目仅暴露同 Agent 的 Previous setup preset', async () => {
    const projectServices = services({ ok: true, value: null })
    const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
    expect(result).toMatchObject({ ok: true, value: { resources: [], previousSetupPreset: { id: 'preset/initial-claude' } } })
    expect(projectServices.prepareFolder).not.toHaveBeenCalled()
  })

  it('已管理项目只展示 lock 实际引用的 Library 资源', async () => {
    const projectServices = services({ ok: true, value: { path: '/project', selection: [catalog.resources[0]], skippedCount: 0, gitIgnoreMode: null } })
    const result = await loadProjectOverview({ ...unmanaged, managed: true }, projectServices as unknown as ProjectLibraryServices)
    expect(result).toMatchObject({ ok: true, value: { resources: [{ id: 'instruction/base' }] } })
    expect(projectServices.prepareFolder).toHaveBeenCalledWith('/project', 'claude', catalog)
  })

  it('没有对应初始化预设时不返回沿用旧配置入口', async () => {
    const projectServices = services({ ok: true, value: null })
    projectServices.loadResources.mockResolvedValue({ ok: true, value: { resources: [catalog.resources[0]], unavailableCount: 0 } })
    const result = await loadProjectOverview(unmanaged, projectServices as unknown as ProjectLibraryServices)
    expect(result.ok && result.value.previousSetupPreset).toBeNull()
  })
})
