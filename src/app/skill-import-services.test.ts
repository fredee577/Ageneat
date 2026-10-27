import { beforeEach, expect, it, vi } from 'vitest'
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke, Channel: class { onmessage?: (value: unknown) => void } }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: vi.fn() }))
beforeEach(() => { vi.resetModules(); invoke.mockReset() })
it('forwards GitHub byte progress through the native channel', async () => {
  const { skillImportServices } = await import('./skill-import-services')
  const progress = vi.fn()
  invoke.mockImplementation(async (command, args) => {
    expect(command).toBe('prepare_github_skills')
    expect(args.session).toBe('session'); expect(args.url).toBe('remote')
    args.progress.onmessage({ downloadedBytes: 12, totalBytes: 24, bytesPerSecond: 8 })
    return [{ id: 'staged', status: 'ready' }]
  })
  expect(await skillImportServices.prepareGithub!('session', 'remote', progress)).toMatchObject([{ id: 'staged' }])
  expect(progress).toHaveBeenCalledWith({ downloadedBytes: 12, totalBytes: 24, bytesPerSecond: 8 })
})
