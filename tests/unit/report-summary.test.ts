import { describe, expect, it } from 'vitest'
import {
  entryUserName,
  matchesFilters,
  reportTotals,
  summarizeReport,
  type ReportEntry,
} from '../../shared/reportSummary'
import { zonedDay } from '../../shared/zonedDates'
import { summarizeReport as summarizeForReportsPage } from '../../src/lib/reportGroups'
import type { TimeEntry } from '../../src/lib/timeEntries'

function instant(ms: number) {
  return { toMillis: () => ms, toDate: () => new Date(ms) }
}

function entry(start: string, minutes: number, overrides: Partial<ReportEntry> = {}): ReportEntry {
  const startMs = Date.parse(start)
  return {
    userId: 'u1',
    clientName: null,
    projectName: null,
    taskName: null,
    billable: false,
    startAt: instant(startMs),
    endAt: instant(startMs + minutes * 60_000),
    ...overrides,
  }
}

const labels = { noClient: 'No client', noProject: 'No project', noTask: 'No task' }

describe('summarizeReport (shared)', () => {
  const entries = [
    // 23:30 UTC on Sunday 1 November is already Monday 2 November in Warsaw.
    entry('2026-11-01T23:30:00Z', 60, { clientId: 'c1', clientName: 'Maple', billable: true }),
    entry('2026-11-04T09:00:00Z', 90, { clientId: 'c1', clientName: 'Maple' }),
    entry('2026-11-09T09:00:00Z', 30, { userId: 'u2' }),
  ]

  it('groups by day in the time zone it is given', () => {
    const byDay = (timeZone: string) =>
      summarizeReport(entries, 'day', {
        userName: () => '',
        dayOf: (item) => zonedDay(item.startAt.toMillis(), timeZone),
        labels,
      }).map((group) => group.key)
    expect(byDay('UTC')).toEqual(['2026-11-01', '2026-11-04', '2026-11-09'])
    expect(byDay('Europe/Warsaw')).toEqual(['2026-11-02', '2026-11-04', '2026-11-09'])
  })

  it('groups by week from the workspace week start', () => {
    const weeks = (weekStartsOn: number) =>
      summarizeReport(entries, 'week', {
        userName: () => '',
        dayOf: (item) => zonedDay(item.startAt.toMillis(), 'UTC'),
        labels,
        weekStartsOn,
      }).map(({ key, label, seconds }) => ({ key, label, seconds }))
    expect(weeks(1)).toEqual([
      { key: '2026-10-26', label: '2026-10-26 – 2026-11-01', seconds: 3600 },
      { key: '2026-11-02', label: '2026-11-02 – 2026-11-08', seconds: 5400 },
      { key: '2026-11-09', label: '2026-11-09 – 2026-11-15', seconds: 1800 },
    ])
    expect(weeks(0).map((week) => week.key)).toEqual(['2026-11-01', '2026-11-08'])
  })

  it('names empty clients with the labels it is given', () => {
    const groups = summarizeReport(entries, 'client', { userName: () => '', dayOf: () => '', labels })
    expect(groups.map((group) => [group.label, group.seconds, group.billableSeconds])).toEqual([
      ['Maple', 9000, 3600],
      ['No client', 1800, 0],
    ])
    expect(groups[0].children?.map((child) => child.label)).toEqual(['No project'])
  })

  it('adds up totals the same way as the groups', () => {
    expect(reportTotals(entries)).toEqual({ count: 3, seconds: 10_800, billableSeconds: 3600 })
    expect(reportTotals([{ ...entries[0], endAt: null }])).toEqual({ count: 1, seconds: 0, billableSeconds: 0 })
  })

  it('gives the Reports page the same groups when the time zones match', () => {
    // Vitest runs in Europe/Warsaw, so the page's local days are Warsaw days.
    const pageEntries = entries.map((item, index) => ({ ...item, id: `e${index}`, description: '' }) as TimeEntry)
    const userName = (item: { userId: string }) => item.userId
    for (const groupBy of ['day', 'client', 'project', 'task', 'user'] as const) {
      expect(
        summarizeReport(pageEntries, groupBy, {
          userName,
          dayOf: (item) => zonedDay(item.startAt.toMillis(), 'Europe/Warsaw'),
          labels,
        }),
      ).toEqual(summarizeForReportsPage(pageEntries, groupBy, userName))
    }
  })
})

describe('matchesFilters', () => {
  const item = entry('2026-11-04T09:00:00Z', 60, { clientId: 'c1', projectId: 'p1', taskId: 't1', billable: true })
  const none = { userId: '', clientId: '', projectId: '', taskId: '', billable: '' as const }

  it('keeps entries matching every filter', () => {
    expect(matchesFilters(item, none)).toBe(true)
    expect(matchesFilters(item, { ...none, clientId: 'c1', projectId: 'p1', taskId: 't1', billable: 'yes' })).toBe(true)
    expect(matchesFilters(item, { ...none, projectId: 'p2' })).toBe(false)
    expect(matchesFilters(item, { ...none, billable: 'no' })).toBe(false)
  })
})

describe('entryUserName', () => {
  it('prefers the member, then the snapshot, then the fallback', () => {
    const members = [{ uid: 'u1', displayName: ' Ada ', email: 'ada@example.test' }]
    expect(entryUserName({ userId: 'u1' }, members, 'Unknown')).toBe('Ada')
    expect(entryUserName({ userId: 'u2', userDisplayName: 'Ben' }, members, 'Unknown')).toBe('Ben')
    expect(entryUserName({ userId: 'u2', userDisplayName: 'u2' }, members, 'Unknown')).toBe('Unknown')
  })
})
