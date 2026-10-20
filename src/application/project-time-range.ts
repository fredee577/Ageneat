import type { ProjectListItem } from '../contracts/project-discovery'
import type { ProjectTimeRange } from '../contracts/preferences'

export function filterProjectsByTimeRange(projects: readonly ProjectListItem[], range: ProjectTimeRange, now = Date.now()): ProjectListItem[] {
  if (range === 'all') return [...projects]
  const months = { oneMonth: 1, threeMonths: 3, sixMonths: 6, oneYear: 12 }[range]
  const cutoff = new Date(now)
  const day = cutoff.getDate()
  // 按本地日历月回溯，月末截到目标月最后一天。 / Subtract calendar months, clamping month-end dates.
  cutoff.setDate(1)
  cutoff.setMonth(cutoff.getMonth() - months)
  const lastDay = new Date(cutoff.getFullYear(), cutoff.getMonth() + 1, 0).getDate()
  cutoff.setDate(Math.min(day, lastDay))
  return projects.filter(project => typeof project.updatedAt === 'number' && Number.isFinite(project.updatedAt) && project.updatedAt > 0 && project.updatedAt >= cutoff.getTime())
}
