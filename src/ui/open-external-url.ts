import { openUrl } from '@tauri-apps/plugin-opener'

type NativeUrlOpener = (url: string) => Promise<void>

/** 统一外链打开策略：原生打开失败时回退至浏览器。 / Use the browser when the native opener fails. */
export async function openExternalUrl(url: string, nativeOpenUrl: NativeUrlOpener = openUrl): Promise<boolean> {
  try {
    await nativeOpenUrl(url)
    return true
  } catch {
    return window.open(url, '_blank', 'noopener,noreferrer') !== null
  }
}
