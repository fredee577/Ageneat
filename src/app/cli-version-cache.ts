import type { VersionCache } from '../application/cli-version-schedule'
export const cliVersionCache: VersionCache = {
  read(id) {
    try {
      const entry = JSON.parse(localStorage.getItem(`ageneat.cliVersion.${id}`) ?? 'null')
      if (!entry || !Number.isFinite(entry.checkedAt) || entry.checkedAt < 0 || !entry.result) return null
      if (entry.result.status === 'available') return typeof entry.result.version === 'string' && entry.result.version.length <= 200 ? entry : null
      return ['failed', 'timeout', 'unsupported', 'notChecked'].includes(entry.result.status) ? entry : null
    } catch { return null }
  },
  write(id, entry) { try { localStorage.setItem(`ageneat.cliVersion.${id}`, JSON.stringify(entry)) } catch { /* 缓存不可用不阻止结果展示。 / Cache failure does not block displaying results. */ } },
}
