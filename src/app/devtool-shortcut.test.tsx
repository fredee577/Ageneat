import { afterEach, expect, it, vi } from 'vitest'
import type { DevtoolProps } from './devtool'

const hooks = vi.hoisted(() => ({ visible: false, effect: undefined as undefined | (() => undefined | (() => void)) }))
vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useState: () => [hooks.visible, (update: (value: boolean) => boolean) => { hooks.visible = update(hooks.visible) }],
  useEffect: (effect: () => undefined | (() => void)) => { hooks.effect = effect },
}))
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); hooks.visible = false })
it('Command Shift T 切换显示，忽略长按和其他组合，卸载后移除监听', async () => {
  vi.stubEnv('DEV', true)
  const target = new EventTarget()
  vi.stubGlobal('window', {
    addEventListener: (type: string, listener: EventListener) => target.addEventListener(type, listener),
    removeEventListener: (type: string, listener: EventListener) => target.removeEventListener(type, listener),
  })
  const { Devtool } = await import('./devtool')
  const props = {} as DevtoolProps
  expect(Devtool(props)).toBeNull()
  const cleanup = hooks.effect!()
  const press = (extra = {}) => {
    const event = new Event('keydown', { cancelable: true })
    Object.assign(event, { metaKey: true, shiftKey: true, ctrlKey: false, altKey: false, code: 'KeyT', repeat: false, isComposing: false }, extra)
    target.dispatchEvent(event)
    return event
  }
  expect(press().defaultPrevented).toBe(true)
  expect(Devtool(props)).not.toBeNull()
  press({ repeat: true }); expect(hooks.visible).toBe(true)
  press({ metaKey: false }); expect(hooks.visible).toBe(true)
  press({ code: 'KeyD' }); expect(hooks.visible).toBe(true)
  press(); expect(Devtool(props)).toBeNull()
  cleanup!(); press(); expect(hooks.visible).toBe(false)
})
