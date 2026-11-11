import { afterEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  cleanup: undefined as (() => void) | undefined,
  update: vi.fn(), destroy: vi.fn(), overlayUpdate: vi.fn(), overlayDestroy: vi.fn(), create: vi.fn(),
}))
vi.mock('react', () => ({ useEffect: (effect: () => () => void) => { mocks.cleanup = effect() } }))
vi.mock('overlayscrollbars', () => ({ OverlayScrollbars: mocks.create }))
vi.mock('./scrollbar-layer', () => ({ createScrollbarLayer: () => ({ layer: {}, update: mocks.overlayUpdate, destroy: mocks.overlayDestroy }) }))
import { PageScrollbars } from './page-scrollbars'

afterEach(() => { mocks.cleanup?.(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('首次异步加载完成才初始化，普通列表项变化重算范围，忽略覆盖层自身变化', () => {
  let busy = true
  let overflowY = 'hidden'
  let disabled = false
  let resize = () => {}
  let mutation: MutationCallback = () => {}
  let frame: FrameRequestCallback = () => {}
  class ElementStub {
    isConnected = true
    style = { position: '' }
    parentElement = null
    getAttribute() { return disabled ? 'true' : null }
    matches() { return true }
    querySelector() { return null }
    closest(selector: string): unknown {
      if (selector === '[aria-busy="true"]') return busy ? this : null
      if (selector.startsWith('.scrollbar-layer') || selector === '[data-scrollbar-scope]') return null
      return this
    }
  }
  const viewport = new ElementStub()
  const body = { getAttribute: () => null, querySelectorAll: () => [viewport], matches: () => false }
  const request = vi.fn((callback: FrameRequestCallback) => { frame = callback; return 1 })
  vi.stubGlobal('Element', ElementStub)
  vi.stubGlobal('document', { body })
  vi.stubGlobal('window', { addEventListener: (_name: string, callback: () => void) => { resize = callback }, removeEventListener: vi.fn() })
  vi.stubGlobal('getComputedStyle', () => ({ overflowX: 'hidden', overflowY, position: 'static' }))
  vi.stubGlobal('requestAnimationFrame', request)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: MutationCallback) { mutation = callback }
    observe() {}
    disconnect() {}
  })
  mocks.create.mockReturnValue({ update: mocks.update, destroy: mocks.destroy })
  PageScrollbars({ enabled: true })
  expect(mocks.create).not.toHaveBeenCalled()
  busy = false
  mutation([{ type: 'attributes', target: viewport, attributeName: 'aria-busy' } as unknown as MutationRecord], {} as MutationObserver)
  frame(0)
  expect(mocks.create).not.toHaveBeenCalled()
  overflowY = 'auto'
  resize()
  frame(0)
  expect(mocks.create).toHaveBeenCalledOnce()
  mutation([{ type: 'childList', target: viewport, addedNodes: [new ElementStub()], removedNodes: [] } as unknown as MutationRecord], {} as MutationObserver)
  frame(0)
  expect(mocks.update).toHaveBeenCalledWith(true)
  disabled = true
  mutation([{ type: 'attributes', target: viewport, attributeName: 'data-scrollbar-disabled' } as unknown as MutationRecord], {} as MutationObserver)
  frame(0)
  expect(mocks.destroy).toHaveBeenCalledOnce()
  expect(mocks.overlayDestroy).toHaveBeenCalledOnce()
  expect(mocks.create).toHaveBeenCalledOnce()
  frame(0)
  expect(mocks.destroy).toHaveBeenCalledOnce()
  disabled = false
  mutation([{ type: 'attributes', target: viewport, attributeName: 'data-scrollbar-disabled' } as unknown as MutationRecord], {} as MutationObserver)
  frame(0)
  expect(mocks.create).toHaveBeenCalledTimes(2)
  request.mockClear()
  const overlay = new ElementStub()
  overlay.closest = () => overlay
  mutation([{ type: 'attributes', target: overlay } as unknown as MutationRecord], {} as MutationObserver)
  expect(request).not.toHaveBeenCalled()
})
