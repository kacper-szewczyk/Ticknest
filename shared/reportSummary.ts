// Report filters and hour totals, shared by the Reports page and the MCP read tools so both add time up the same
// way. Pure: no Firebase, no i18n. Callers pass in the labels and the way to name a day and a user.

import { addDays, startOfWeekDay } from './zonedDates'

/** An instant; Firestore timestamps from either SDK satisfy it. */
export type Instant = { toMillis(): number }

/** The parts of a time entry reports need; the web app's `TimeEntry` satisfies it. */
export type ReportEntry = {
  userId: string
  userDisplayName?: string
  clientName: string | null
  projectName: string | null
  taskName: string | null
  clientId?: string | null
  projectId?: string | null
  taskId?: string | null
  billable: boolean
  startAt: Instant
  endAt: Instant | null
}

export type ReportFilters = {
  startDay: string
  endDay: string
  userId: string
  clientId: string
  projectId: string
  taskId: string
  billable: '' | 'yes' | 'no'
}

// Firestore filters by date and user; these filters are applied after the read.
export function matchesFilters(entry: ReportEntry, filters: Omit<ReportFilters, 'startDay' | 'endDay'>): boolean {
  return (
    (!filters.clientId || entry.clientId === filters.clientId) &&
    (!filters.projectId || entry.projectId === filters.projectId) &&
    (!filters.taskId || entry.taskId === filters.taskId) &&
    (!filters.billable || entry.billable === (filters.billable === 'yes'))
  )
}

export type ReportMember = { uid: string; displayName?: string | null; email?: string | null }

/**
 * Names the user who tracked an entry: the member's display name, then email, then the name snapshotted on the
 * entry, then `fallback`. Never returns a raw user ID.
 */
export function entryUserName(
  entry: Pick<ReportEntry, 'userId' | 'userDisplayName'>,
  members: readonly ReportMember[],
  fallback: string,
): string {
  const member = members.find((item) => item.uid === entry.userId)
  const snapshot = entry.userDisplayName?.trim()
  return (
    member?.displayName?.trim() ||
    member?.email?.trim() ||
    (snapshot && snapshot !== entry.userId ? snapshot : '') ||
    fallback
  )
}

/** Every way a report can group time. The Reports page offers all but `week`. */
export type SummaryGroupBy = 'day' | 'week' | 'client' | 'project' | 'task' | 'user'

export type ReportGroup = {
  key: string
  label: string
  /** Extra context for the label, e.g. the client of a project lane. */
  caption?: string
  count: number
  seconds: number
  billableSeconds: number
  /** Nested rows for swimlanes: projects within a client lane, tasks within a project lane. */
  children?: ReportGroup[]
}

export type ReportTotals = { count: number; seconds: number; billableSeconds: number }

/** Labels for entries without a client, project or task, in the caller's language. */
export type EmptyLabels = { noClient: string; noProject: string; noTask: string }

export type SummaryOptions<T extends ReportEntry> = {
  userName: (entry: T) => string
  /** The calendar day (YYYY-MM-DD) an entry belongs to, in the report's time zone. */
  dayOf: (entry: T) => string
  labels: EmptyLabels
  /** Needed for `week`: 0 = Sunday, 1 = Monday. Defaults to Monday. */
  weekStartsOn?: number
}

/** Whole seconds a completed entry lasted; zero for a running one. */
export function entrySeconds(entry: Pick<ReportEntry, 'startAt' | 'endAt'>): number {
  return entry.endAt ? Math.max(0, Math.floor((entry.endAt.toMillis() - entry.startAt.toMillis()) / 1000)) : 0
}

/** Entry count, time and billable time across `entries`. */
export function reportTotals(entries: readonly ReportEntry[]): ReportTotals {
  const totals: ReportTotals = { count: 0, seconds: 0, billableSeconds: 0 }
  for (const entry of entries) {
    const seconds = entrySeconds(entry)
    totals.count += 1
    totals.seconds += seconds
    if (entry.billable) totals.billableSeconds += seconds
  }
  return totals
}

type Dimension = { key: string; label: string; caption?: string }

// Catalog items are keyed by ID when the entry has one, so two projects sharing a name stay apart.
function catalogDimension(id: string | null | undefined, name: string | null, emptyLabel: string): Dimension {
  return { key: id || (name ? `name:${name}` : ''), label: name || emptyLabel }
}

function dimension<T extends ReportEntry>(entry: T, groupBy: SummaryGroupBy, options: SummaryOptions<T>): Dimension {
  switch (groupBy) {
    case 'day': {
      const day = options.dayOf(entry)
      return { key: day, label: day }
    }
    case 'week': {
      const start = startOfWeekDay(options.dayOf(entry), options.weekStartsOn ?? 1)
      return { key: start, label: `${start} – ${addDays(start, 6)}` }
    }
    case 'client':
      return catalogDimension(entry.clientId, entry.clientName, options.labels.noClient)
    case 'project':
      return {
        ...catalogDimension(entry.projectId, entry.projectName, options.labels.noProject),
        caption: entry.clientName ?? '',
      }
    case 'task':
      return catalogDimension(entry.taskId, entry.taskName, options.labels.noTask)
    case 'user':
      return { key: entry.userId, label: options.userName(entry) }
  }
}

const CHILD_DIMENSION: Partial<Record<SummaryGroupBy, SummaryGroupBy>> = { client: 'project', project: 'task' }

function sortGroups(groups: ReportGroup[], groupBy: SummaryGroupBy) {
  // Days and weeks read best in calendar order; everything else ranks by time spent.
  return groupBy === 'day' || groupBy === 'week'
    ? groups.sort((left, right) => left.key.localeCompare(right.key))
    : groups.sort((left, right) => right.seconds - left.seconds || left.label.localeCompare(right.label))
}

function group<T extends ReportEntry>(
  entries: readonly T[],
  groupBy: SummaryGroupBy,
  options: SummaryOptions<T>,
  topLevel: boolean,
): ReportGroup[] {
  const buckets = new Map<string, { group: ReportGroup; entries: T[] }>()
  for (const entry of entries) {
    const { key, label, caption: dimensionCaption } = dimension(entry, groupBy, options)
    // Inside a lane the parent already names the context, so only top-level rows carry a caption.
    const caption = topLevel ? dimensionCaption : undefined
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = {
        group: { key, label, ...(caption ? { caption } : {}), count: 0, seconds: 0, billableSeconds: 0 },
        entries: [],
      }
      buckets.set(key, bucket)
    }
    const seconds = entrySeconds(entry)
    bucket.group.count += 1
    bucket.group.seconds += seconds
    if (entry.billable) bucket.group.billableSeconds += seconds
    bucket.entries.push(entry)
  }
  const childBy = topLevel ? CHILD_DIMENSION[groupBy] : undefined
  const groups = [...buckets.values()].map(({ group: result, entries: groupEntries }) =>
    childBy ? { ...result, children: group(groupEntries, childBy, options, false) } : result,
  )
  return sortGroups(groups, groupBy)
}

/**
 * Summarises report entries for one grouping. Client and project groups are swimlanes: each lane carries its
 * projects (or tasks) as children, and lane totals add up to the report totals.
 */
export function summarizeReport<T extends ReportEntry>(
  entries: readonly T[],
  groupBy: SummaryGroupBy,
  options: SummaryOptions<T>,
): ReportGroup[] {
  return group(entries, groupBy, options, true)
}
