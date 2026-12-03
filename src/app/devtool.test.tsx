import { afterEach, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { NativeGateway } from '../application/ports/native-gateway'

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules() })

it.each([
  { development: true, switchValue: 'false' },
  { development: false, switchValue: 'true' },
])('初始隐藏或生产构建不挂载 devtool，也不调用业务接口：%j', async ({ development, switchValue }) => {
  vi.stubEnv('DEV', development)
  vi.stubEnv('VITE_DEVTOOL', switchValue)
  const { Devtool, devtoolEnabled } = await import('./devtool')
  const action = vi.fn()
  const gateway = new Proxy({}, { get: () => { throw new Error('不应访问业务接口') } }) as NativeGateway
  expect(devtoolEnabled).toBe(development)
  expect(renderToStaticMarkup(<Devtool onToggleLocale={async () => true} gateway={gateway} backupId={null} windowSize={{ width: 1080, height: 800 }} onBackupRestored={action} onEnterDaily={action} onReturnToInitialization={action} />)).toBe('')
  expect(action).not.toHaveBeenCalled()
})
