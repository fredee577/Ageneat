import type { PluginScanRow } from './plugin-scan'
import type { ResourceDeletePreview } from '../contracts/resource-delete'
import type { ResourceDeleteServices } from './library-resource-delete'
import type { AdapterRegistry } from './ports/adapter-registry'
import type { NativeGateway } from './ports/native-gateway'
import { scanUserResourceStage } from './resource-scan'
import { isMissingPlugin } from './plugin-files'

export interface PluginRemovalEntry { row: PluginScanRow; preview: ResourceDeletePreview }
export interface PluginRemovalServices {
  prepare(rows: PluginScanRow[]): Promise<{ entries: PluginRemovalEntry[]; skipped: string[] }>
  remove(entries: PluginRemovalEntry[], update: (id: string, removed: boolean) => void): Promise<void>
}
export function createPluginRemovalServices(adapters: AdapterRegistry, gateway: NativeGateway, deletion: ResourceDeleteServices): PluginRemovalServices {
  async function missing(rows: PluginScanRow[]) {
    const found = new Set<string>()
    for (const agent of new Set(rows.map(row => row.agentId))) {
      const scan = await scanUserResourceStage(agent, 'plugin', adapters, gateway)
      if (!scan.ok) continue
      for (const row of rows.filter(row => row.agentId === agent && row.status === 'invalid' && !row.readOnly)) {
        try {
          const source = await gateway.readPluginSource!(row.id, row.path)
          if (source.ok && await isMissingPlugin(source.value, scan.value, adapters, gateway)) found.add(row.id)
        } catch { /* 无法确认则保留。 / Keep entries when verification fails. */ }
      }
    }
    return found
  }
  const itemKey = (item: ResourceDeletePreview['items'][number]) => JSON.stringify([item.scope, item.item, item.path])
  return {
    async prepare(rows) {
      const confirmed = await missing(rows), entries: PluginRemovalEntry[] = [], skipped: string[] = []
      for (const row of rows) {
        if (!confirmed.has(row.id)) { skipped.push(row.name); continue }
        const preview = await deletion.prepare(row.id)
        if (preview.ok) entries.push({ row, preview: preview.value })
        else skipped.push(row.name)
      }
      return { entries, skipped }
    },
    async remove(entries, update) {
      const confirmed = await missing(entries.map(entry => entry.row))
      for (const entry of entries) {
        let removed = false
        try {
          if (confirmed.has(entry.row.id)) {
            // 前项可能已修改共享预设；重新准备，但不扩大用户确认的删除范围。 / Refresh shared presets without expanding approved scope.
            const fresh = await deletion.prepare(entry.row.id)
            const approved = new Set(entry.preview.items.map(itemKey))
            if (fresh.ok && fresh.value.items.every(item => approved.has(itemKey(item)))) {
              removed = (await deletion.remove({ resourceId: entry.row.id, checksum: fresh.value.checksum })).ok
            }
          }
        } catch { /* 单项失败继续处理其他确认项。 / Continue after an individual failure. */ }
        update(entry.row.id, removed)
      }
    },
  }
}
