import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({ popup: vi.fn(), close: vi.fn(), item: vi.fn(), disabled: vi.fn(), menu: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/api/menu', () => ({
  PredefinedMenuItem: { new: mock.item }, MenuItem: { new: mock.disabled }, Menu: { new: mock.menu },
}))
import { attachEditContextMenu, editContextAvailability } from './edit-context-menu'
class ElementStub {
  isContentEditable = false
  closest(selector: string) { return selector === 'input, textarea' && this instanceof InputStub ? this : null }
}
class InputStub extends ElementStub {
  type = 'text'
  disabled = false
  readOnly = false
  selectionStart = 0
  selectionEnd = 0
}
const listeners = new Map<string, (event: MouseEvent) => void>()
let selected = ''
beforeEach(() => {
  vi.stubEnv('DEV', false)
  selected = ''
  vi.stubGlobal('Element', ElementStub)
  vi.stubGlobal('HTMLElement', ElementStub)
  vi.stubGlobal('HTMLInputElement', InputStub)
  vi.stubGlobal('HTMLTextAreaElement', class extends InputStub {})
  vi.stubGlobal('document', {
    getSelection: () => ({ toString: () => selected }),
    addEventListener: (name: string, handler: (event: MouseEvent) => void) => listeners.set(name, handler),
    removeEventListener: (name: string) => listeners.delete(name),
  })
})
afterEach(() => { listeners.clear(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks() })
it('空白区域复制粘贴均置灰，关闭后释放菜单', async () => {
  mock.disabled.mockImplementation(async () => ({ close: mock.close }))
  mock.menu.mockResolvedValue({ popup: mock.popup, close: mock.close })
  const dispose = attachEditContextMenu({ copy: '复制', paste: '粘贴' })
  listeners.get('contextmenu')!({ target: new ElementStub(), clientX: 20, clientY: 40, preventDefault: vi.fn() } as unknown as MouseEvent)
  await vi.waitFor(() => expect(mock.close).toHaveBeenCalledTimes(3))
  expect(mock.disabled.mock.calls.map(([options]) => options)).toEqual([
    { text: '复制', enabled: false }, { text: '粘贴', enabled: false },
  ])
  expect(mock.item).not.toHaveBeenCalled()
  expect(mock.popup).toHaveBeenCalledOnce()
  dispose()
  expect(listeners.size).toBe(0)
})
it('输入框按选区、只读和禁用状态判断', () => {
  const input = new InputStub()
  const availability = () => editContextAvailability(input as unknown as EventTarget)
  expect(availability()).toEqual({ copy: false, paste: true })
  input.selectionEnd = 3
  expect(availability()).toEqual({ copy: true, paste: true })
  input.readOnly = true
  expect(availability()).toEqual({ copy: true, paste: false })
  input.disabled = true
  expect(availability()).toEqual({ copy: false, paste: false })
})
it('选中正文允许复制但不允许粘贴', () => {
  selected = 'example'
  expect(editContextAvailability(new ElementStub() as unknown as EventTarget)).toEqual({ copy: true, paste: false })
})
it('可编辑正文允许粘贴', () => {
  const editor = new ElementStub()
  editor.isContentEditable = true
  expect(editContextAvailability(editor as unknown as EventTarget)).toEqual({ copy: false, paste: true })
})

it('开发版不拦截右键，保留原生检查元素的命中位置', () => {
  vi.stubEnv('DEV', true)
  const dispose = attachEditContextMenu({ copy: '复制', paste: '粘贴' })
  expect(listeners.has('contextmenu')).toBe(false)
  expect(mock.menu).not.toHaveBeenCalled()
  dispose()
})
