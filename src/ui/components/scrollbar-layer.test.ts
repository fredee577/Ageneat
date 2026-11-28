import { afterEach, expect, it, vi } from 'vitest'
import { createScrollbarLayer } from './scrollbar-layer'

afterEach(() => vi.unstubAllGlobals())

it('保持内边缘定位，自身滚动不测量，外层滚动合并更新并在卸载时清理', () => {
  const events = new Map<string, EventListener>()
  let pending: FrameRequestCallback = () => {}
  let resize: ResizeObserverCallback = () => {}
  const observe = vi.fn()
  const request = vi.fn((callback: FrameRequestCallback) => { pending = callback; return 7 })
  const cancel = vi.fn()
  const disconnect = vi.fn()
  const remove = vi.fn()
  class ElementStub { contains() { return true } matches() { return false } }
  const header = { classList: { contains: () => false } }
  const parent = Object.assign(new ElementStub(), {
    children: [header],
    offsetWidth: 400, offsetHeight: 300, scrollLeft: 10, scrollTop: 20, clientLeft: 1, clientTop: 1, clientWidth: 398, clientHeight: 298,
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 400, height: 300 }), append: vi.fn(),
  })
  const layer = { className: '', style: { setProperty: vi.fn() }, offsetParent: parent, isConnected: true, remove }
  const bounds = vi.fn(() => ({ left: 130, top: 80 }))
  const viewport = Object.assign(new ElementStub(), {
    parentElement: parent, isConnected: true, clientLeft: 1, clientTop: 1, clientWidth: 200, clientHeight: 120,
    getBoundingClientRect: bounds, getClientRects: () => [{}],
  })
  let clipParent = false
  vi.stubGlobal('getComputedStyle', (element: unknown) => ({ borderTopRightRadius: '14px', borderBottomRightRadius: '14px', zIndex: '1200', overflowX: element === parent && clipParent ? 'hidden' : 'visible', overflowY: element === parent && clipParent ? 'hidden' : 'visible' }))
  vi.stubGlobal('Element', ElementStub)
  vi.stubGlobal('document', {
    createElement: () => layer,
    addEventListener: (name: string, listener: EventListener) => events.set(name, listener),
    removeEventListener: (name: string) => events.delete(name),
  })
  vi.stubGlobal('window', { scrollX: 0, scrollY: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() })
  vi.stubGlobal('requestAnimationFrame', request)
  vi.stubGlobal('cancelAnimationFrame', cancel)
  vi.stubGlobal('ResizeObserver', class { constructor(callback: ResizeObserverCallback) { resize = callback } observe = observe; disconnect = disconnect })
  const onResize = vi.fn()
  const result = createScrollbarLayer(viewport as unknown as HTMLElement, onResize)
  expect(layer.style).toMatchObject({ left: '40px', top: '50px', width: '200px', height: '120px', borderRadius: '0px', zIndex: '1200' })
  events.get('scroll')!({ target: viewport } as unknown as Event)
  expect(request).not.toHaveBeenCalled()
  expect(bounds).toHaveBeenCalledTimes(1)
  events.get('scroll')!({ target: parent } as unknown as Event)
  events.get('scroll')!({ target: parent } as unknown as Event)
  expect(request).toHaveBeenCalledTimes(1)
  pending(0)
  expect(observe).toHaveBeenCalledWith(header)
  bounds.mockReturnValue({ left: 130, top: 104 })
  resize([], {} as ResizeObserver)
  pending(0)
  expect(layer.style).toMatchObject({ top: '74px', height: '120px' })
  expect(layer.style.setProperty).toHaveBeenCalledWith('--scrollbar-bottom-inset', '8px')
  // 模拟外框裁剪且滚动区向右、向下超出。 / Cover a viewport extending beyond its clipping panel.
  clipParent = true
  bounds.mockReturnValue({ left: 350, top: 300 })
  result.update()
  pending(0)
  expect(layer.style).toMatchObject({ left: '260px', top: '270px', width: '148px', height: '48px', borderRadius: '0px' })
  expect(layer.style.setProperty).toHaveBeenCalledWith('--scrollbar-bottom-inset', '8px')
  expect(layer.style.setProperty).toHaveBeenCalledWith('--scrollbar-top-inset', '7px')
  viewport.clientHeight = 160
  resize([], {} as ResizeObserver)
  pending(0)
  expect(onResize).toHaveBeenCalledOnce()
  result.update()
  pending(0)
  expect(onResize).toHaveBeenCalledOnce()
  result.destroy()
  expect(disconnect).toHaveBeenCalledOnce()
  expect(cancel).toHaveBeenCalled()
  expect(remove).toHaveBeenCalledOnce()
  expect(events.size).toBe(0)
})
