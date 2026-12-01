import { afterEach, expect, it, vi } from 'vitest'
import type { ReactElement, ReactNode } from 'react'
import type { ProjectPlan } from '../../../contracts/project-write'
import type { ConfigurationWriteServices } from '../../../application/project-write'
import { ProjectWriteControls } from './project-write-controls'
import { Button } from '../../components/button'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useEffect: vi.fn(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = typeof value === 'function' ? value(hooks.values[index]) : value }]
  },
}))
vi.mock('react-dom', () => ({ createPortal: (node: ReactNode) => node }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
afterEach(() => vi.unstubAllGlobals())
function button(node: ReactNode, label: string): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) return node.map(child => button(child, label)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as ReactElement<Record<string, unknown>>
  if (element.type === Button && (element.props.children === label || Array.isArray(element.props.children) && element.props.children.includes(label))) return element
  return button(element.props.children as ReactNode, label) ?? button(element.props.footer as ReactNode, label)
}
it('新项目 Create 仅准备计划，取消不写入，确认后才执行并启动后续会话', async () => {
  hooks.values = []; hooks.cursor = 0
  vi.stubGlobal('document', { body: {} })
  const plan = { snapshot: { input: { path: '/project' }, lock: null, files: [] }, resources: [], writes: [], skills: [], conflicts: [] } as unknown as ProjectPlan
  const services = {
    prepareProject: vi.fn(async () => ({ ok: true, value: plan })),
    applyProject: vi.fn(async () => ({ ok: true, value: { skippedSkills: [] } })),
    pendingProject: vi.fn(async () => ({ ok: true, value: null })),
  } as unknown as ConfigurationWriteServices
  const onSaved = vi.fn()
  const render = () => { hooks.cursor = 0; return ProjectWriteControls({ path: '/project', agentId: 'claude', resources: [], gitIgnoreMode: null, disabled: false, changeConfig: false, services, onBusyChange: vi.fn(), onSaved }) }
  const click = (tree: ReactNode, label: string) => (button(tree, label)!.props.onClick as () => void)()
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
  click(render(), 'newProject.create'); await settle()
  expect(button(render(), 'projectWrite.createConfirm')).toBeDefined()
  expect(services.applyProject).not.toHaveBeenCalled()
  click(render(), 'newProject.cancel')
  expect(button(render(), 'projectWrite.createConfirm')).toBeUndefined()
  expect(services.applyProject).not.toHaveBeenCalled()
  click(render(), 'newProject.create'); await settle()
  click(render(), 'projectWrite.createConfirm'); await settle()
  expect(services.applyProject).toHaveBeenCalledExactlyOnceWith(plan)
  expect(onSaved).toHaveBeenCalledWith({ skippedSkills: [], startInitialSession: true })
})

it.each([['absent', true], ['absent', false], ['existing', true], ['failed', true]] as const)('首会话选项：历史 %s，自动启动 %s', async (history, autoStart) => {
  hooks.values = []; hooks.cursor = 0
  vi.stubGlobal('document', { body: {} })
  const plan = { snapshot: { input: { path: '/project' }, lock: null, files: [] }, resources: [], writes: [], skills: [], conflicts: [] } as unknown as ProjectPlan
  const services = { prepareProject: vi.fn(async () => ({ ok: true, value: plan })), applyProject: vi.fn(async () => ({ ok: true, value: { skippedSkills: [] } })), pendingProject: vi.fn(async () => ({ ok: true, value: null })) } as unknown as ConfigurationWriteServices
  const initialSessions = { start: vi.fn(), hasHistory: vi.fn(async () => history === 'failed' ? { ok: false as const, error: { code: 'operationFailed' as const, params: { reason: 'historyReadFailed' } } } : { ok: true as const, value: history === 'existing' }) }
  const onSaved = vi.fn()
  const render = () => { hooks.cursor = 0; return ProjectWriteControls({ path: '/project', agentId: 'claude', resources: [], gitIgnoreMode: null, disabled: false, changeConfig: false, services, initialSessions, onBusyChange: vi.fn(), onSaved }) }
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
  ;(button(render(), 'newProject.create')!.props.onClick as () => void)(); await settle()
  expect(services.applyProject).not.toHaveBeenCalled()
  if (history === 'failed') { expect(button(render(), 'projectWrite.createConfirm')).toBeUndefined(); return }
  const { Checkbox } = await import('../../components/form-controls')
  const checkbox = (node: ReactNode): ReactElement<Record<string, unknown>> | undefined => {
    if (Array.isArray(node)) return node.map(checkbox).find(Boolean)
    if (!node || typeof node !== 'object' || !('props' in node)) return undefined
    const element = node as ReactElement<Record<string, unknown>>
    return element.type === Checkbox ? element : checkbox(element.props.children as ReactNode)
  }
  if (history === 'absent') {
    expect(checkbox(render())!.props.checked).toBe(true)
    if (!autoStart) (checkbox(render())!.props.onChange as (event: unknown) => void)({ currentTarget: { checked: false } })
  } else expect(checkbox(render())).toBeUndefined()
  ;(button(render(), 'projectWrite.createConfirm')!.props.onClick as () => void)(); await settle()
  expect(onSaved).toHaveBeenCalledWith({ skippedSkills: [], startInitialSession: history === 'absent' && autoStart })
  expect(initialSessions.start).not.toHaveBeenCalled()
})

it.each([['copy', 'symlink'], ['symlink', 'copy']] as const)('已有 Skill 仅切换 %s 到 %s 也进入确认并提交', async (before, after) => {
  hooks.values = []; hooks.cursor = 0
  vi.stubGlobal('document', { body: {} })
  const refs = [{ resourceId: 'skill/demo' }]
  const plan = { snapshot: { input: { path: '/project', skillModes: { 'skill/demo': after } }, lock: { resources: refs, outputs: [{ path: '.claude/skills/demo', mode: before }] }, files: [], resources: [] }, resources: refs, writes: [], skills: [{ resourceId: 'skill/demo', path: '.claude/skills/demo', replace: true, mode: after }], conflicts: [] } as unknown as ProjectPlan
  const services = { prepareProject: vi.fn(async () => ({ ok: true, value: plan })), applyProject: vi.fn(async () => ({ ok: true, value: { skippedSkills: [] } })), pendingProject: vi.fn(async () => ({ ok: true, value: null })) } as unknown as ConfigurationWriteServices
  const render = () => { hooks.cursor = 0; return ProjectWriteControls({ path: '/project', agentId: 'claude', resources: refs, skillModes: { 'skill/demo': after }, gitIgnoreMode: null, disabled: false, changeConfig: true, services, onBusyChange: vi.fn(), onSaved: vi.fn() }) }
  const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve() }
  ;(button(render(), 'projectWrite.apply')!.props.onClick as () => void)(); await settle()
  expect(button(render(), 'projectWrite.confirm')).toBeDefined()
  expect(services.applyProject).not.toHaveBeenCalled()
  ;(button(render(), 'projectWrite.confirm')!.props.onClick as () => void)(); await settle()
  expect(services.applyProject).toHaveBeenCalledExactlyOnceWith(plan)
})

it.each(['claude', 'codex'] as const)('%s 已有 Lock 仅纳管原生 Plugin 也进入确认', async agent => {
  hooks.values = []; hooks.cursor = 0
  vi.stubGlobal('document', { body: {} })
  const path = agent === 'claude' ? '.claude/settings.json' : '.codex/config.toml'
  const pluginRemoval = { path, expectedHash: 'hash', identifiers: [], retainedIdentifiers: ['demo@market'] }
  const plan = { snapshot: { input: { path: '/project', pluginRemoval }, lock: { resources: [], outputs: [] }, files: [] }, resources: [], writes: [{ path, bytes: [], ownedKeys: agent === 'claude' ? ['demo@market'] : [], ...(agent === 'codex' ? { pluginKeys: ['demo@market'] } : {}) }], skills: [], conflicts: [] } as unknown as ProjectPlan
  const services = { prepareProject: vi.fn(async () => ({ ok: true, value: plan })), applyProject: vi.fn(async () => ({ ok: true, value: { skippedSkills: [] } })), pendingProject: vi.fn(async () => ({ ok: true, value: null })) } as unknown as ConfigurationWriteServices
  const render = () => { hooks.cursor = 0; return ProjectWriteControls({ path: '/project', agentId: agent, resources: [], pluginRemoval, gitIgnoreMode: null, disabled: false, changeConfig: true, services, onBusyChange: vi.fn(), onSaved: vi.fn() }) }
  ;(button(render(), 'projectWrite.apply')!.props.onClick as () => void)()
  for (let i = 0; i < 8; i++) await Promise.resolve()
  expect(button(render(), 'projectWrite.confirm')).toBeDefined()
  expect(services.applyProject).not.toHaveBeenCalled()
})

it.each([false, true])('独立确认返回 %s，取消不执行 Apply，确认只执行一次', async confirmed => {
  hooks.values = []; hooks.cursor = 0
  vi.stubGlobal('document', { body: {} })
  const plan = { snapshot: { input: { path: '/home' }, lock: null, files: [] }, resources: [], writes: [], skills: [], conflicts: [] } as unknown as ProjectPlan
  const services = { prepareProject: vi.fn(async () => ({ ok: true, value: plan })), applyProject: vi.fn(async () => ({ ok: true, value: { skippedSkills: [] } })), pendingProject: vi.fn(async () => ({ ok: true, value: null })) } as unknown as ConfigurationWriteServices
  const beforeApply = vi.fn(async () => confirmed)
  const render = () => { hooks.cursor = 0; return ProjectWriteControls({ scope: 'user', path: '/home', agentId: 'agentsSharedSkills', resources: [], gitIgnoreMode: null, disabled: false, changeConfig: true, services, beforeApply, onBusyChange: vi.fn(), onSaved: vi.fn() }) }
  const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
  ;(button(render(), 'projectWrite.apply')!.props.onClick as () => void)(); await settle()
  ;(button(render(), 'projectWrite.confirm')!.props.onClick as () => void)(); await settle()
  expect(beforeApply).toHaveBeenCalledExactlyOnceWith(plan)
  expect(services.applyProject).toHaveBeenCalledTimes(confirmed ? 1 : 0)
  expect(button(render(), 'projectWrite.confirm')).toBeUndefined()
})

it('空路径允许点击 Create 提示必填，但不准备计划；真实路径仍等待加载完成', () => {
  hooks.values = []; hooks.cursor = 0
  const onMissingPath = vi.fn()
  const services = { prepareProject: vi.fn() } as unknown as ConfigurationWriteServices
  const render = (path: string) => {
    hooks.cursor = 0
    return ProjectWriteControls({ path, onMissingPath, agentId: 'claude', readyToPrepare: false, resources: [], gitIgnoreMode: null, disabled: false, changeConfig: false, services, onBusyChange: vi.fn(), onSaved: vi.fn() })
  }
  const create = button(render(''), 'newProject.create')!
  expect(create.props.disabled).toBe(false)
  ;(create.props.onClick as () => void)()
  expect(onMissingPath).toHaveBeenCalledOnce()
  expect(services.prepareProject).not.toHaveBeenCalled()
  expect(button(render('/project'), 'newProject.create')!.props.disabled).toBe(true)
})
