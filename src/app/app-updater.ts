import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { AppUpdater, type AppUpdateInfo, type AppUpdateCheck, type UpdateProgress } from '../application/updates/app-updater'

export const appUpdater = new AppUpdater({
  check: () => invoke<AppUpdateCheck>('check_app_update'),
  install: () => invoke<void>('install_app_update'),
  cancel: () => invoke<boolean>('cancel_app_update'),
  listen: callback => listen<UpdateProgress>('app-update-progress', event => callback(event.payload)),
  completed: () => invoke<AppUpdateInfo | null>('read_completed_app_update'),
  dismiss: () => invoke<void>('dismiss_completed_app_update'),
})
let started = false
export function startAppUpdater() {
  if (started || !isTauri()) return
  started = true
  void appUpdater.loadCompleted()
  setTimeout(() => { void appUpdater.check() }, 1500)
}
