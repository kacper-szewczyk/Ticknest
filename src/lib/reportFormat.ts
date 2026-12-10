import { i18n } from '../i18n'
import type { TimeEntry } from './timeEntries'
import type { WorkspaceMember } from './workspaces'
import { formatElapsed, localDayBounds } from './dates'
import { entryUserName, type ReportFilters } from '../../shared/reportSummary'
import type { EntryAmount } from './amounts'

export { matchesFilters, type ReportFilters } from '../../shared/reportSummary'

/** Returns the start of the first local day and the exclusive end of the last one. */
export function reportRange(filters: Pick<ReportFilters, 'startDay' | 'endDay'>): [Date, Date] {
  const [start] = localDayBounds(filters.startDay)
  const [, end] = localDayBounds(filters.endDay)
  return [start, end]
}

export type ReportMember = Pick<WorkspaceMember, 'uid' | 'displayName' | 'email'>

/** The name shown for an entry whose user can't be named, in the active UI language. */
export function unknownUser(): string {
  return i18n.t('reports.unknownUser')
}

/**
 * Names the user who tracked an entry: the member's display name, then email, then the name snapshotted on the
 * entry. Never returns a raw user ID.
 */
export function reportUserName(
  entry: Pick<TimeEntry, 'userId' | 'userDisplayName'>,
  members: readonly ReportMember[],
): string {
  return entryUserName(entry, members, unknownUser())
}

export function csvField(value: string | number | boolean | null | undefined): string {
  const text = value == null ? '' : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function localDate(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function localDateTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).format(date)
}

/**
 * With `withAmounts`, the Rate, Amount and Currency columns are added (owners and managers, the invoicing feature).
 */
export function csvHeader(timeZone: string, withAmounts = false): string {
  const { t } = i18n
  const headers = [
    t('reports.columns.date'),
    t('reports.columns.user'),
    t('reports.columns.description'),
    t('reports.columns.client'),
    t('reports.columns.project'),
    t('reports.columns.task'),
    t('reports.csv.start', { timeZone }),
    t('reports.csv.end', { timeZone }),
    t('reports.columns.duration'),
    t('reports.columns.billable'),
    ...(withAmounts ? [t('reports.columns.rate'), t('reports.columns.amount'), t('reports.columns.currency')] : []),
  ]
  return headers.map(csvField).join(',')
}

/** An amount as a plain number for CSV: 15050 → "150.50". */
export function csvMoney(amountMinor: number): string {
  return (amountMinor / 100).toFixed(2)
}

/**
 * Formats a completed entry as one CSV line, with dates in the report's time zone. Pass `amount` to add the Rate, Amount
 * and Currency columns: null leaves them empty for an entry without an amount; leave it out to omit the columns.
 */
export function csvRow(
  entry: TimeEntry & { endAt: NonNullable<TimeEntry['endAt']> },
  timeZone: string,
  userName: string,
  amount?: EntryAmount | null,
): string {
  const start = entry.startAt.toDate()
  const end = entry.endAt.toDate()
  const seconds = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000))
  return [
    localDate(start, timeZone),
    userName,
    entry.description,
    entry.clientName,
    entry.projectName,
    entry.taskName,
    localDateTime(start, timeZone),
    localDateTime(end, timeZone),
    formatElapsed(seconds),
    entry.billable ? i18n.t('reports.yes') : i18n.t('reports.no'),
    ...(amount === undefined
      ? []
      : amount === null
        ? ['', '', '']
        : [csvMoney(amount.hourlyRateMinor), csvMoney(amount.amountMinor), amount.currency]),
  ]
    .map(csvField)
    .join(',')
}

/** Formats the time of day (24-hour, minutes) in the report's time zone. */
export function localTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
    date,
  )
}

/**
 * Filters report entries by free-text search over description, client, project and task, plus the user name when
 * `userName` is given (managers and owners). Case-insensitive; every whitespace-separated term must appear in some
 * field. Runs in memory over entries already loaded for the report, since Firestore has no full-text search.
 */
export function searchReportEntries<T extends TimeEntry>(
  entries: readonly T[],
  search: string,
  userName?: (entry: T) => string,
): T[] {
  const terms = search.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) return [...entries]
  return entries.filter((entry) => {
    const haystack = [entry.description, entry.clientName, entry.projectName, entry.taskName, userName?.(entry)]
      .filter(Boolean)
      .join('\n')
      .toLocaleLowerCase()
    return terms.every((term) => haystack.includes(term))
  })
}
