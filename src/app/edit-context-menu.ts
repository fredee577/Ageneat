import { isTauri } from '@tauri-apps/api/core'
import { LogicalPosition } from '@tauri-apps/api/dpi'
import { Menu, MenuItem, PredefinedMenuItem } from '@tauri-apps/api/menu'

export function editContextAvailability(target: EventTarget | null): { copy: boolean; paste: boolean } {
  const element = target instanceof Element ? target : null
  const input = element?.closest('input, textarea')
  const textInput = input instanceof HTMLTextAreaElement || (input instanceof HTMLInputElement
    && ['text', 'search', 'url', 'tel', 'email', 'password', 'number'].includes(input.type))
  const editable = element instanceof HTMLElement && element.isContentEditable
  const blocked = !!element?.closest('[inert]')
  return {
    copy: !blocked && (textInput
      ? !input.disabled && (input.selectionEnd ?? 0) > (input.selectionStart ?? 0)
      : !!document.getSelection()?.toString()),
    paste: !blocked && (textInput ? !input.disabled && !input.readOnly : editable),
  }
}

export function attachEditContextMenu(labels: { copy: string; paste: string }): () => void {
  // 开发版保留原生命中位置，让检查元素定位到右键节点。 / Native development menus preserve the hit target for element inspection.
  if (!isTauri() || import.meta.env.DEV) return () => {}
  let disposed = false
  let opening = false
  const show = (event: MouseEvent) => {
    event.preventDefault()
    if (opening) return
    opening = true
    const available = editContextAvailability(event.target)
    const position = new LogicalPosition(event.clientX, event.clientY)
    void (async () => {
      const items: (MenuItem | PredefinedMenuItem)[] = []
      let menu: Menu | undefined
      try {
        // 原生编辑项不能手动置灰；不可操作时使用禁用项，保留可用项的原生编辑行为。 / Disabled substitutes preserve native editing for available actions.
        for (const [key, item] of [['copy', 'Copy'], ['paste', 'Paste']] as const) {
          items.push(available[key]
            ? await PredefinedMenuItem.new({ item, text: labels[key] })
            : await MenuItem.new({ text: labels[key], enabled: false }))
        }
        menu = await Menu.new({ items })
        if (!disposed) await menu.popup(position)
      } finally {
        await menu?.close()
        await Promise.all(items.map(item => item.close()))
      }
    })().catch(error => { console.error('Could not open edit context menu', error) }).finally(() => { opening = false })
  }
  document.addEventListener('contextmenu', show, true)
  return () => {
    disposed = true
    document.removeEventListener('contextmenu', show, true)
  }
}
