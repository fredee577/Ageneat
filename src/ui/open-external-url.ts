import { openUrl } from '@tauri-apps/plugin-opener'

type NativeUrlOpener = (url: string) => Promise<void>

export async function openExternalUrl(url: string, nativeOpenUrl: NativeUrlOpener = openUrl): Promise<boolean> {
  try {
    await nativeOpenUrl(url)
    return true
  } catch {
    return window.open(url, '_blank', 'noopener,noreferrer') !== null
  }
}
