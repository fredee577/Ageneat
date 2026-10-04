import type { WindowSettings } from '../contracts/window-settings'
import type { NativeGateway } from '../application/ports/native-gateway'

const emptyWindowSettings: WindowSettings = { height: null, width: null }

export async function loadWindowSettings(gateway: NativeGateway): Promise<WindowSettings> {
  if (!gateway.readWindowSettings) return emptyWindowSettings
  const result = await gateway.readWindowSettings()
  return result.ok ? result.value : emptyWindowSettings
}

export async function saveWindowSettings(settings: WindowSettings, gateway: NativeGateway): Promise<boolean> {
  if (!gateway.saveWindowSettings) return false
  return (await gateway.saveWindowSettings(settings)).ok
}
