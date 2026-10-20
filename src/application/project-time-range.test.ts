import { expect, it } from 'vitest'
import { filterProjectsByTimeRange } from './project-time-range'
import type { ProjectListItem } from '../contracts/project-discovery'

const project = (id: string, updatedAt?: number): ProjectListItem => ({ id, updatedAt, agentId: 'codex', source: 'history', path: `/${id}`, name: id, sessionIds: ['session'], sessionCount: 1 })
const time = (year: number, month: number, day: number) => new Date(year, month - 1, day, 12).getTime()

it('全部保留无时间项，限定范围只依据最新活跃时间且包含边界', () => {
  const now = time(2026, 10, 20)
  const items = [project('boundary', time(2026, 9, 20)), project('old', time(2026, 9, 20) - 1), project('recent', now), project('unknown'), project('invalid', NaN)]
  expect(filterProjectsByTimeRange(items, 'all', now)).toEqual(items)
  expect(filterProjectsByTimeRange(items, 'oneMonth', now).map(p => p.id)).toEqual(['boundary', 'recent'])
  expect(items).toHaveLength(5)
})

it('支持三个月、六个月和一年', () => {
  const now = time(2026, 10, 20)
  const items = [project('three', time(2026, 7, 20)), project('six', time(2026, 4, 20)), project('year', time(2025, 10, 20)), project('older', time(2025, 10, 19))]
  expect(filterProjectsByTimeRange(items, 'threeMonths', now).map(p => p.id)).toEqual(['three'])
  expect(filterProjectsByTimeRange(items, 'sixMonths', now).map(p => p.id)).toEqual(['three', 'six'])
  expect(filterProjectsByTimeRange(items, 'oneYear', now).map(p => p.id)).toEqual(['three', 'six', 'year'])
})

it('月末和闰年边界截到目标月末', () => {
  expect(filterProjectsByTimeRange([project('feb', time(2026, 2, 28))], 'oneMonth', time(2026, 3, 31))).toHaveLength(1)
  expect(filterProjectsByTimeRange([project('leap', time(2024, 2, 29))], 'oneMonth', time(2024, 3, 31))).toHaveLength(1)
  expect(filterProjectsByTimeRange([project('year', time(2023, 2, 28))], 'oneYear', time(2024, 2, 29))).toHaveLength(1)
})
