import { i18n } from '../i18n'
import { localDayString } from './dates'
import type { TimeEntry } from './timeEntries'
import { summarizeReport as summarizeShared, type ReportGroup, type SummaryGroupBy } from '../../shared/reportSummary'

export { entrySeconds, type ReportGroup } from '../../shared/reportSummary'

/** The groupings the Reports page offers; the MCP tools can also group by week. */
export type GroupBy = Exclude<SummaryGroupBy, 'week'>

const GROUP_BY_OPTIONS: readonly { value: GroupBy; managersOnly?: boolean }[] = [
  { value: 'day' },
  { value: 'client' },
  { value: 'project' },
  { value: 'task' },
  { value: 'user', managersOnly: true },
]

/** The tab label for a group-by value, in the active UI language. */
export function groupByLabel(groupBy: GroupBy): string {
  return i18n.t(`reports.groups.${groupBy}`)
}

/** The tabs a viewer may use: regular members only see their own entries, so grouping by user is noise for them. */
export function groupByOptions(canSeeAllEntries: boolean) {
  return GROUP_BY_OPTIONS.filter((option) => canSeeAllEntries || !option.managersOnly).map((option) => ({
    value: option.value,
    label: groupByLabel(option.value),
  }))
}

/** Reads a group-by value from untrusted input (the URL), falling back to Day when it is unknown or not allowed. */
export function parseGroupBy(value: string | null | undefined, canSeeAllEntries: boolean): GroupBy {
  return groupByOptions(canSeeAllEntries).find((option) => option.value === value)?.value ?? 'day'
}

/**
 * Summarises report entries for one group-by tab. Client and Project tabs return swimlanes: each lane carries its
 * projects (or tasks) as children, and lane totals add up to the report totals.
 */
export function summarizeReport(
  entries: readonly TimeEntry[],
  groupBy: GroupBy,
  userName: (entry: TimeEntry) => string,
): ReportGroup[] {
  return summarizeShared(entries, groupBy, {
    userName,
    dayOf: (entry) => localDayString(entry.startAt.toDate()),
    labels: {
      noClient: i18n.t('reports.noClient'),
      noProject: i18n.t('reports.noProject'),
      noTask: i18n.t('reports.noTask'),
    },
  })
}
