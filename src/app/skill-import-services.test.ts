import { beforeEach, expect, it, vi } from 'vitest'
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: vi.fn() }))
beforeEach(() => { vi.resetModules(); invoke.mockReset() })
it('caches probes for five minutes and supports explicit retry', async () => {
  const { skillImportServices } = await import('./skill-import-services')
  invoke.mockResolvedValue({ endpoint: 'githubApi', connected: true, milliseconds: 12 })
  const signal = new AbortController().signal
  await skillImportServices.check('githubApi', signal); await skillImportServices.check('githubApi', signal)
  expect(invoke).toHaveBeenCalledTimes(1)
  await skillImportServices.check('githubApi', signal, true); expect(invoke).toHaveBeenCalledTimes(2)
})
it('cancels native requests and never caches a cancelled response', async () => {
  const { skillImportServices } = await import('./skill-import-services')
  let finish!: (result: unknown) => void
  invoke.mockImplementation((command: string) => command === 'check_skill_import_connection' ? new Promise(resolve => { finish = resolve }) : Promise.resolve())
  const controller = new AbortController()
  const request = skillImportServices.check('npm', controller.signal)
  controller.abort(); expect(invoke).toHaveBeenCalledWith('cancel_skill_import_connection', expect.objectContaining({ requestId: expect.any(String) }))
  finish({ endpoint: 'npm', connected: true, milliseconds: 1 })
  await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  invoke.mockResolvedValue({ endpoint: 'npm', connected: true, milliseconds: 2 })
  await skillImportServices.check('npm', new AbortController().signal)
  expect(invoke.mock.calls.filter(([name]) => name === 'check_skill_import_connection')).toHaveLength(2)
})
