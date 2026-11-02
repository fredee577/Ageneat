import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HTMLAttributes, ReactElement, ReactNode } from 'react'
import type { ResourcePreviewDocument, ResourcePreviewRequest } from '../../contracts/resource-preview'
import { EditResourcePreview, OverviewResourcePreview, ResourcePreviewReaderContext, ResourcePreviewScopeContext } from './resource-preview-card'

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0, effects: [] as Array<() => void | (() => void)>, reader: undefined as undefined | ((request: ResourcePreviewRequest) => Promise<ResourcePreviewDocument>) }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useId: () => 'preview',
  useContext: (context: unknown) => context === ResourcePreviewScopeContext ? { agentId: 'codex', scope: 'project', projectPath: '' } : context === ResourcePreviewReaderContext ? hooks.reader : undefined,
  useState: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = initial
    return [hooks.values[index], (value: unknown) => { hooks.values[index] = value }]
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++
    if (!(index in hooks.values)) hooks.values[index] = { current: initial }
    return hooks.values[index]
  },
  useEffect: (effect: () => void | (() => void)) => { hooks.effects.push(effect) },
}))
vi.mock('react-dom', () => ({ createPortal: (node: unknown) => node }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

type PreviewElement = ReactElement<HTMLAttributes<HTMLElement> & { ref: { current: unknown } }>
function find(node: ReactNode, className: string): PreviewElement | undefined {
  if (Array.isArray(node)) return node.map(child => find(child, className)).find(Boolean)
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined
  const element = node as PreviewElement
  return element.props.className === className ? element : find(element.props.children, className)
}
let previewVariant: 'edit' | 'overview' = 'edit'
const render = () => { hooks.cursor = 0; hooks.effects = []; return (previewVariant === 'overview' ? OverviewResourcePreview : EditResourcePreview)({ item: { name: 'demo', kind: 'skill', body: 'long content', source: hooks.reader ? { path: 'demo', resourceId: 'skill/demo', native: true } : undefined } }) }
const events = new Map<string, EventListener>()
let cleanup: (() => void) | void
beforeEach(() => {
  previewVariant = 'edit'; hooks.values = []; hooks.reader = undefined; events.clear(); cleanup = undefined
  vi.useFakeTimers()
  vi.stubGlobal('window', {
    innerWidth: 1024, innerHeight: 768,
    dispatchEvent: vi.fn(),
    addEventListener: (name: string, callback: EventListener) => events.set(name, callback),
    removeEventListener: (name: string) => events.delete(name),
  })
  vi.stubGlobal('document', { body: {} })
})
afterEach(() => { cleanup?.(); vi.useRealTimers(); vi.unstubAllGlobals() })

function openPreview(left = 20, right = 100) {
  const trigger = find(render(), 'resource-preview-trigger')!
  const anchor = { contains: (node: unknown) => node === anchor, getBoundingClientRect: () => ({ left, right, top: 20, bottom: 40 }) }
  trigger.props.ref.current = anchor
  trigger.props.onMouseEnter!({} as never)
  vi.advanceTimersByTime(400)
  const tree = render()
  const popover = find(tree, 'resource-preview-popover')!
  const viewport = find(tree, 'resource-preview-card')!
  const scrollbar = {}
  popover.props.ref.current = {
    querySelectorAll: () => [],
    contains: (node: unknown) => node === viewport || node === scrollbar,
    getBoundingClientRect: () => ({ left: 108, right: 468, top: 20, bottom: 440 }),
  }
  cleanup = hooks.effects[1]()
  return { trigger, popover, viewport, scrollbar }
}

it('移入兄弟滚动条取消关闭，点击滚动条和内部滚动保持浮窗', () => {
  const { trigger, popover, viewport, scrollbar } = openPreview()
  trigger.props.onMouseLeave!({} as never)
  popover.props.onMouseEnter!({} as never)
  events.get('pointerdown')!({ target: scrollbar } as unknown as Event)
  events.get('scroll')!({ target: viewport } as unknown as Event)
  vi.advanceTimersByTime(1000)
  expect(find(render(), 'resource-preview-popover')).toBeDefined()
  events.get('pointerdown')!({ target: {} } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
})

it.each(['pointerup', 'pointercancel'])('拖动中移出和失焦不关闭，%s 在外部结束后延迟关闭', type => {
  const { popover, scrollbar } = openPreview()
  popover.props.onPointerDownCapture!({} as never)
  events.get('pointerdown')!({ target: scrollbar } as unknown as Event)
  popover.props.onMouseLeave!({} as never)
  popover.props.onBlur!({ relatedTarget: null } as never)
  vi.advanceTimersByTime(1000)
  expect(find(render(), 'resource-preview-popover')).toBeDefined()
  events.get(type)!({ type, clientX: 500, clientY: 500 } as unknown as Event)
  vi.advanceTimersByTime(199)
  expect(find(render(), 'resource-preview-popover')).toBeDefined()
  vi.advanceTimersByTime(1)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
})

it('内部松开保持浮窗，Escape 关闭并清理全局监听', () => {
  const { popover } = openPreview()
  popover.props.onPointerDownCapture!({} as never)
  popover.props.onMouseLeave!({} as never)
  events.get('pointerup')!({ type: 'pointerup', clientX: 460, clientY: 100 } as unknown as Event)
  vi.advanceTimersByTime(1000)
  expect(find(render(), 'resource-preview-popover')).toBeDefined()
  events.get('keydown')!({ key: 'Escape' } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
  cleanup?.(); cleanup = undefined
  expect(events.size).toBe(0)
})

it('外层页面滚动仍关闭浮窗', () => {
  openPreview()
  events.get('scroll')!({ target: {} } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
})

it('首次挂载已有最终位置，异步正文就绪前阻止滚动条初始化，再次打开复用正文', async () => {
  let finish!: (document: ResourcePreviewDocument) => void
  hooks.reader = vi.fn(() => new Promise<ResourcePreviewDocument>(resolve => { finish = resolve }))
  const { popover, viewport } = openPreview()
  expect(popover.props.style).toEqual({ width: 414, left: 108, top: 20 })
  expect(viewport.props['aria-busy']).toBe(true)
  hooks.effects[3]()
  finish({ text: 'loaded content', truncated: false })
  await vi.advanceTimersByTimeAsync(0)
  expect(find(render(), 'resource-preview-card')!.props['aria-busy']).toBe(false)
  events.get('keydown')!({ key: 'Escape' } as unknown as Event)
  cleanup?.()
  expect(openPreview().viewport.props['aria-busy']).toBe(false)
  hooks.effects[3]()
  expect(hooks.reader).toHaveBeenCalledTimes(1)
})

it('读取失败后解除加载状态，错误内容仍可正常初始化滚动条', async () => {
  hooks.reader = () => Promise.reject(new Error('read failed'))
  openPreview()
  hooks.effects[3]()
  await vi.advanceTimersByTimeAsync(0)
  expect(find(render(), 'resource-preview-card')!.props['aria-busy']).toBe(false)
})

it.each([
  { variant: 'edit' as const, viewport: 1600, left: 600, right: 700, expected: 708 },
  { variant: 'overview' as const, viewport: 1600, left: 600, right: 700, expected: 178 },
  { variant: 'overview' as const, viewport: 1024, left: 20, right: 100, expected: 108 },
  { variant: 'edit' as const, viewport: 1024, left: 800, right: 880, expected: 378 },
  { variant: 'overview' as const, viewport: 500, left: 200, right: 280, expected: 74 },
  { variant: 'edit' as const, viewport: 320, left: 100, right: 180, expected: 12 },
])('$variant 在 $viewport 宽窗口按优先方向弹出并避让边缘', ({ variant, viewport, left, right, expected }) => {
  previewVariant = variant
  window.innerWidth = viewport
  const { popover } = openPreview(left, right)
  expect(popover.props.style).toMatchObject({ left: expected, width: Math.min(414, viewport - 24) })
})

it.each(['edit', 'overview'] as const)('%s 临时拖宽后重新触发恢复默认尺寸', variant => {
  previewVariant = variant
  const { trigger } = openPreview()
  const handle = find(render(), 'resource-preview-resize resource-preview-resize--right')!
  const capture = vi.fn()
  handle.props.onPointerDown!({ button: 0, clientX: 522, pointerId: 1, preventDefault: vi.fn(), currentTarget: { setPointerCapture: capture } } as never)
  trigger.props.onMouseLeave!({} as never)
  events.get('pointermove')!({ clientX: 642 } as unknown as Event)
  vi.advanceTimersByTime(500)
  expect(find(render(), 'resource-preview-popover')!.props.style).toMatchObject({ left: 108, width: 534 })
  expect(capture).toHaveBeenCalledWith(1)
  find(render(), 'resource-preview-trigger')!.props.onFocus!({} as never)
  vi.advanceTimersByTime(400)
  expect(find(render(), 'resource-preview-popover')!.props.style?.width).toBe(534)
  events.get('pointermove')!({ clientX: 3000 } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')!.props.style).toMatchObject({ left: 108, width: 904 })
  events.get('keydown')!({ key: 'Escape' } as unknown as Event)
  cleanup?.()
  expect(openPreview().popover.props.style?.width).toBe(414)
})

it('向左拖宽保持右边缘，限制窗口边界且不能缩小到默认宽度以下', () => {
  previewVariant = 'overview'
  openPreview(800, 880)
  const handle = find(render(), 'resource-preview-resize resource-preview-resize--left')!
  handle.props.onPointerDown!({ button: 0, clientX: 378, pointerId: 1, preventDefault: vi.fn(), currentTarget: { setPointerCapture: vi.fn() } } as never)
  events.get('pointermove')!({ clientX: 278 } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')!.props.style).toMatchObject({ left: 278, width: 514 })
  events.get('pointermove')!({ clientX: -100 } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')!.props.style).toMatchObject({ left: 12, width: 780 })
  events.get('pointermove')!({ clientX: 700 } as unknown as Event)
  expect(find(render(), 'resource-preview-popover')!.props.style).toMatchObject({ left: 378, width: 414 })
  events.get('pointercancel')!({ type: 'pointercancel' } as unknown as Event)
  vi.advanceTimersByTime(200)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
})


it('在边框外的拖拽图标上松开仍保持卡片，离开后才关闭', () => {
  const { popover } = openPreview()
  const element = popover.props.ref.current as { querySelectorAll: () => unknown[] }
  element.querySelectorAll = () => [{ getBoundingClientRect: () => ({ left: 464, right: 474, top: 210, bottom: 240 }) }]
  popover.props.onPointerDownCapture!({} as never)
  events.get('pointerup')!({ type: 'pointerup', clientX: 472, clientY: 225 } as unknown as Event)
  vi.advanceTimersByTime(500)
  expect(find(render(), 'resource-preview-popover')).toBeDefined()
  popover.props.onMouseLeave!({} as never)
  vi.advanceTimersByTime(200)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
})

it.each([[98, 200], [478, 200], [200, 10], [200, 450]])('拖动松开在外侧 10px 缓冲区（%s，%s）保持显示', (clientX, clientY) => {
  const { popover } = openPreview()
  popover.props.onPointerDownCapture!({} as never)
  popover.props.onMouseLeave!({} as never)
  events.get('pointerup')!({ type: 'pointerup', clientX, clientY } as unknown as Event)
  vi.advanceTimersByTime(1000)
  expect(find(render(), 'resource-preview-popover')).toBeDefined()
  popover.props.onMouseLeave!({} as never)
  vi.advanceTimersByTime(200)
  expect(find(render(), 'resource-preview-popover')).toBeUndefined()
})
