import { beforeEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SharedSkillsServices } from '../../../application/shared-skills'
import type { SharedSkillsView } from '../../../contracts/shared-skills'
import { SharedSkillsPanels } from './shared-skills-panels'

const state = vi.hoisted(() => ({ effects: [] as Array<() => void | (() => void)>, cursor: 0, loaded: false, pins: [] as string[], editing: false, pending: false, recoveryOpen: false, clean: false, view: null as SharedSkillsView | null }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: (effect: () => void | (() => void)) => { state.effects.push(effect) },
  useState: (initial: unknown) => { const index = state.cursor++; return [index === 0 ? state.loaded : index === 1 ? state.view : index === 3 ? state.pending : index === 6 ? state.editing : index === 17 ? state.pins : index === 10 && state.clean ? JSON.stringify([[], {}, {}]) : typeof initial === 'function' ? (initial as () => unknown)() : initial, vi.fn()] },
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const services = {} as SharedSkillsServices
beforeEach(() => { state.effects = []; state.cursor = 0; state.loaded = false; state.editing = false; state.pending = false; state.recoveryOpen = false; state.clean = false; state.view = null; state.pins = [] })
const render = (active = true) => renderToStaticMarkup(<SharedSkillsPanels active={active} services={services} onCount={() => {}} />)

it('静态说明显示首批支持项，未读取时不伪装为空目录', () => {
  const html = render()
  expect(html).toContain('Codex')
  expect(html).toContain('Pi Agent')
  expect(html).toContain('libraryDetail.loading')
  expect(html).not.toContain('sharedSkills.empty')
})

it('不存在共享目录仍可进入 Edit，并明确提示目录缺失', () => {
  state.view = { path: '/home/.agents/skills', directoryExists: false, rows: [], library: [], modifiedIds: [], selection: [], inspection: { files: [], resources: [], lock: null } }
  const html = render()
  expect(html).toContain('sharedSkills.missing')
  expect(html).toMatch(/<button[^>]*(?<!disabled="")>projects.edit<\/button>/)
  expect(html).not.toContain('sharedSkills.empty')
})

it('空配置仍展示 SKILL 分区标题', () => {
  state.view = { path: '/home/.agents/skills', directoryExists: true, rows: [], library: [], modifiedIds: [], selection: [], inspection: { files: [], resources: [], lock: null } }
  const html = render()
  expect(html).toContain('NEWPROJECT.CATEGORIES.SKILL')
  expect(html).not.toContain('sharedSkills.empty')
  expect(html).not.toContain('NEWPROJECT.CATEGORIES.MCP')
})

it('切换到 Agent 时保留共享面板且隐藏两个区域', () => {
  const html = render(false)
  expect(html).toContain('class="shared-skills-details agents-details" hidden=""')
  expect(html).toContain('class="shared-skills-overview agents-content" hidden=""')
})

it('Edit 复用双栏选择与预览，仅提供 Skill 分类', () => {
  state.editing = true
  state.view = { path: '/home/.agents/skills', directoryExists: true, rows: [], library: [], modifiedIds: [], selection: [], inspection: { files: [], resources: [], lock: null } }
  const html = render()
  expect(html).toContain('new-project-layout new-project-layout--user shared-skills-edit-layout')
  expect(html).toContain('class="resource-list"')
  expect(html).toContain('class="project-preview"')
  expect(html).toContain('newProject.categories.skill')
  expect(html).not.toContain('newProject.categories.plugin')
  expect(html).not.toContain('aria-modal="true"')
})

it('进入 Agents 时即使共享区未选中也只执行轻量发现', async () => {
  const discover = vi.fn(async () => ({ ok: true as const, value: { names: ['demo', 'known'], newNames: ['demo'] } }))
  const load = vi.fn()
  const onCount = vi.fn()
  renderToStaticMarkup(<SharedSkillsPanels autoImportEnabled active={false} services={{ discover, load } as unknown as SharedSkillsServices} onCount={onCount} />)
  const cleanup = state.effects[1]()
  state.effects[2]()
  await Promise.resolve()
  expect(discover).toHaveBeenCalledTimes(1)
  expect(load).not.toHaveBeenCalled()
  expect(onCount).toHaveBeenCalledWith(2)
  if (typeof cleanup === 'function') cleanup()
})

it('数量发现不依赖自动入库开关', async () => {
  const discover = vi.fn(async () => ({ ok: true as const, value: { names: ['new-skill'], newNames: ['new-skill'] } }))
  const onCount = vi.fn()
  renderToStaticMarkup(<SharedSkillsPanels autoImportEnabled={false} active={false} services={{ discover } as unknown as SharedSkillsServices} onCount={onCount} />)
  const cleanup = state.effects[1]()
  await Promise.resolve()
  expect(onCount).toHaveBeenCalledWith(1)
  if (typeof cleanup === 'function') cleanup()
})

it('Shared Edit 接入全局置顶设置、按钮及置顶排序', async () => {
  state.editing = true
  state.pins = ['skill/z-pinned']
  const library = ['a-normal', 'z-pinned'].map(name => ({ id: `skill/${name}`, kind: 'skill' as const, name, description: '', path: '', tags: [], estimatedTokens: 0 }))
  state.view = { path: '/home/.agents/skills', directoryExists: true, rows: [], library, modifiedIds: [], selection: [], inspection: { files: [], resources: [], lock: null } }
  const pinSettings = { load: vi.fn(async () => ({ ok: true as const, value: { pinnedResourceIds: state.pins } })), set: vi.fn() }
  const html = renderToStaticMarkup(<SharedSkillsPanels active services={services} pinSettings={pinSettings} onCount={() => {}} />)
  state.effects[0]()
  await Promise.resolve()
  expect(pinSettings.load).toHaveBeenCalledOnce()
  expect(html).toContain('has-bookmark')
  expect(html.indexOf('z-pinned')).toBeLessThan(html.indexOf('a-normal'))
})

it('共享编辑顶部导航无改动直接返回，有改动时先阻止离开', () => {
  state.editing = true
  state.clean = true
  const guard = { current: null as ((navigate: () => void) => void) | null }
  renderToStaticMarkup(<SharedSkillsPanels active services={services} onCount={() => {}} navigationGuardRef={guard} />)
  const cleanups = state.effects.filter(effect => effect.toString().includes("navigationGuardRef")).map(effect => effect())
  const navigate = vi.fn()
  guard.current!(navigate)
  expect(navigate).toHaveBeenCalledOnce()
  cleanups.forEach(cleanup => cleanup?.())
  expect(guard.current).toBeNull()

  state.cursor = 0; state.effects = []; state.clean = false
  renderToStaticMarkup(<SharedSkillsPanels active services={services} onCount={() => {}} navigationGuardRef={guard} />)
  const dirtyCleanups = state.effects.filter(effect => effect.toString().includes("navigationGuardRef")).map(effect => effect())
  navigate.mockClear()
  guard.current!(navigate)
  expect(navigate).not.toHaveBeenCalled()
  dirtyCleanups.forEach(cleanup => cleanup?.())
})

it('共享页面不再保留恢复弹窗和 Resume 入口', () => {
  const html = render()
  expect(html).not.toContain('sharedSkills.recoveryFailed')
  expect(html).not.toContain('sharedSkills.resume')
})

it('隐藏的 Shared 面板不弹出恢复提示', () => {
  state.pending = true
  state.recoveryOpen = true
  expect(render(false)).not.toContain('aria-modal="true"')
})

it('首次加载不提供重试，读取失败后才显示重试', () => {
  expect(render()).not.toContain('libraryDetail.retry')
  state.cursor = 0
  state.loaded = true
  const html = render()
  expect(html).toContain('sharedSkills.readFailed')
  expect(html).toContain('libraryDetail.retry')
})
it('已有资源刷新期间保留列表，不切回加载占位', () => {
  state.loaded = false
  state.view = { path: '/home/.agents/skills', directoryExists: true, rows: [], library: [], modifiedIds: [], selection: [{ id: 'skill/sample', kind: 'skill', name: 'sample', path: '/home/.agents/skills/sample', estimatedTokens: 0, description: '', tags: [] }], inspection: { files: [], resources: [], lock: null } }
  const html = render()
  expect(html).toContain('sample')
  expect(html).not.toContain('libraryDetail.loading')
  expect(html).not.toContain('libraryDetail.retry')
})

it('记住不再提示后不展示共享目录建议', () => {
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => 'true') })
  try {
    expect(render()).not.toContain('class="shared-skills-tip"')
  } finally { vi.unstubAllGlobals() }
})
