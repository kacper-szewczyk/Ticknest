// Read-only MCP tools: the catalog, members, time entries and hour totals. Every read runs as the connected user,
// so firestore.rules decide what each role sees; the role checks here only turn a refused read into a clear message.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import {
  entryUserName,
  reportTotals,
  summarizeReport,
  type ReportGroup,
  type SummaryGroupBy,
} from '../../../shared/reportSummary'
import {
  daysInRange,
  isCalendarDay,
  isValidTimeZone,
  zonedDateTime,
  zonedDay,
  zonedRange,
} from '../../../shared/zonedDates'
import type { ToolContext } from './tools'
import {
  loadAccess,
  loadCatalog,
  loadMembers,
  scanEntries,
  ToolInputError,
  type EntryQuery,
  type EntryRecord,
  type MemberRecord,
  type WorkspaceAccess,
} from './workspaceData'

/** The longest range a tool reads, in days. */
export const MAX_RANGE_DAYS = 366
/** The most entries `list_time_entries` returns at once. */
export const MAX_PAGE_SIZE = 200
const DEFAULT_PAGE_SIZE = 100
/** The most documents one `list_time_entries` page reads, so a narrow filter over a long range stays cheap. */
const MAX_SCANNED_PER_PAGE = 2_000
/** The most entries `summarize_time` adds up, as many as the Reports page exports in memory. */
export const MAX_SUMMARY_ENTRIES = 20_000
/** The most documents `summarize_time` reads, which bounds the cost of a narrow filter over a busy workspace. */
const MAX_SUMMARY_SCANNED = 50_000

const LABELS = { noClient: 'No client', noProject: 'No project', noTask: 'No task' }
const UNKNOWN_USER = 'Unknown user'

const workspaceId = z.string().describe('A workspace ID from list_workspaces.')
const day = (what: string) => z.string().describe(`${what}, as YYYY-MM-DD in the report's time zone.`)

const rangeAndFilters = {
  workspaceId,
  startDate: day('The first day'),
  endDate: day(`The last day, included. At most ${MAX_RANGE_DAYS} days after startDate`),
  userId: z
    .string()
    .optional()
    .describe('Only this person’s time (a uid from list_members). Members can only see their own time.'),
  clientId: z.string().optional().describe('Only time for this client (an ID from list_catalog).'),
  projectId: z.string().optional().describe('Only time for this project (an ID from list_catalog).'),
  taskId: z.string().optional().describe('Only time for this task (an ID from list_catalog).'),
  billable: z.boolean().optional().describe('true for billable time only, false for non-billable time only.'),
  timeZone: z
    .string()
    .optional()
    .describe(
      'IANA time zone that days are counted in, such as Europe/Warsaw. Defaults to yours in the workspace, else UTC.',
    ),
}

type RangeInput = {
  workspaceId: string
  startDate: string
  endDate: string
  userId?: string
  clientId?: string
  projectId?: string
  taskId?: string
  billable?: boolean
  timeZone?: string
}

function jsonResult(structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent }
}

/** Runs a tool, turning a `ToolInputError` into an error result the agent can read and act on. */
async function run(handler: () => Promise<Record<string, unknown>>): Promise<CallToolResult> {
  try {
    return jsonResult(await handler())
  } catch (error) {
    if (error instanceof ToolInputError) return { isError: true, content: [{ type: 'text', text: error.message }] }
    throw error
  }
}

const hours = (seconds: number) => Math.round(seconds / 36) / 100

/** Checks the range and filters, and resolves the time zone days are counted in. */
export function entryQuery(access: WorkspaceAccess, input: RangeInput): EntryQuery & { timeZone: string } {
  if (!isCalendarDay(input.startDate) || !isCalendarDay(input.endDate)) {
    throw new ToolInputError('startDate and endDate must be real days written as YYYY-MM-DD.')
  }
  const days = daysInRange(input.startDate, input.endDate)
  if (days < 1) throw new ToolInputError('endDate must not be before startDate.')
  if (days > MAX_RANGE_DAYS) {
    throw new ToolInputError(
      `The range covers ${days} days; the most is ${MAX_RANGE_DAYS}. Split it into shorter ranges.`,
    )
  }
  if (input.timeZone !== undefined && !isValidTimeZone(input.timeZone)) {
    throw new ToolInputError(`${input.timeZone} is not an IANA time zone, such as Europe/Warsaw or America/New_York.`)
  }
  if (!access.canSeeAllEntries && input.userId && input.userId !== access.uid) {
    throw new ToolInputError('Members can only see their own time. Leave out userId to get yours.')
  }
  const timeZone = input.timeZone ?? access.timeZone ?? 'UTC'
  return {
    access,
    timeZone,
    range: zonedRange(input.startDate, input.endDate, timeZone),
    filters: {
      userId: input.userId ?? '',
      clientId: input.clientId ?? '',
      projectId: input.projectId ?? '',
      taskId: input.taskId ?? '',
      billable: input.billable === undefined ? '' : input.billable ? 'yes' : 'no',
    },
  }
}

function entryOutput(entry: EntryRecord, timeZone: string, members: readonly MemberRecord[]) {
  const seconds = Math.max(0, Math.floor((entry.endAt.toMillis() - entry.startAt.toMillis()) / 1000))
  return {
    id: entry.id,
    date: zonedDay(entry.startAt.toMillis(), timeZone),
    userId: entry.userId,
    userName: entryUserName(entry, members, UNKNOWN_USER),
    description: entry.description,
    clientId: entry.clientId ?? null,
    clientName: entry.clientName,
    projectId: entry.projectId ?? null,
    projectName: entry.projectName,
    taskId: entry.taskId ?? null,
    taskName: entry.taskName,
    billable: entry.billable,
    start: zonedDateTime(entry.startAt.toMillis(), timeZone),
    end: zonedDateTime(entry.endAt.toMillis(), timeZone),
    startAt: entry.startAt.toDate().toISOString(),
    endAt: entry.endAt.toDate().toISOString(),
    durationSeconds: seconds,
    hours: hours(seconds),
  }
}

type GroupOutput = {
  key: string
  label: string
  caption?: string
  entries: number
  seconds: number
  hours: number
  billableSeconds: number
  billableHours: number
  children?: GroupOutput[]
}

function groupOutput(group: ReportGroup): GroupOutput {
  return {
    key: group.key,
    label: group.label,
    ...(group.caption ? { caption: group.caption } : {}),
    entries: group.count,
    seconds: group.seconds,
    hours: hours(group.seconds),
    billableSeconds: group.billableSeconds,
    billableHours: hours(group.billableSeconds),
    ...(group.children ? { children: group.children.map(groupOutput) } : {}),
  }
}

export function registerReadTools(server: McpServer, context: ToolContext): void {
  const access = async (id: string) => {
    const firestore = await context.firestore()
    return { firestore, access: await loadAccess(firestore, context.uid, id) }
  }

  server.registerTool(
    'list_members',
    {
      title: 'List workspace members',
      description:
        'Lists the people in a workspace with their uid, name, email and role. Use a uid to filter time by person. ' +
        'People who left the workspace are included with active: false, because their past time still counts.',
      inputSchema: { workspaceId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore } = await access(input.workspaceId)
        return { workspaceId: input.workspaceId, members: await loadMembers(firestore, input.workspaceId) }
      }),
  )

  server.registerTool(
    'list_catalog',
    {
      title: 'List clients, projects and tasks',
      description:
        'Lists the clients, projects and tasks of a workspace, with their IDs, for filtering time and reading reports. ' +
        'Archived items are left out unless includeArchived is true.',
      inputSchema: {
        workspaceId,
        includeArchived: z.boolean().optional().describe('Also list archived clients, projects and tasks.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore } = await access(input.workspaceId)
        const catalog = await loadCatalog(firestore, input.workspaceId)
        const keep = <T extends { archived: boolean }>(items: T[]) =>
          input.includeArchived ? items : items.filter((item) => !item.archived)
        const clientName = new Map(catalog.clients.map((client) => [client.id, client.name]))
        const projectName = new Map(catalog.projects.map((project) => [project.id, project.name]))
        return {
          workspaceId: input.workspaceId,
          clients: keep(catalog.clients),
          projects: keep(catalog.projects).map((project) => ({
            ...project,
            clientName: project.clientId ? (clientName.get(project.clientId) ?? null) : null,
          })),
          tasks: keep(catalog.tasks).map((task) => ({ ...task, projectName: projectName.get(task.projectId) ?? null })),
        }
      }),
  )

  server.registerTool(
    'list_time_entries',
    {
      title: 'List time entries',
      description:
        'Lists completed time entries in a date range, newest first, with optional filters. Members see only their ' +
        'own entries; owners and managers see everyone’s. Running timers are not included. Results come in pages: ' +
        'when nextCursor is set, call again with it as cursor and the same other arguments.',
      inputSchema: {
        ...rangeAndFilters,
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_PAGE_SIZE)
          .optional()
          .describe(`Entries per page, up to ${MAX_PAGE_SIZE}. Defaults to ${DEFAULT_PAGE_SIZE}.`),
        cursor: z.string().optional().describe('nextCursor from the previous page.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access: workspace } = await access(input.workspaceId)
        const request = entryQuery(workspace, input)
        const [scan, members] = await Promise.all([
          scanEntries(firestore, request, {
            maxMatches: input.limit ?? DEFAULT_PAGE_SIZE,
            maxScanned: MAX_SCANNED_PER_PAGE,
            after: input.cursor,
          }),
          loadMembers(firestore, input.workspaceId),
        ])
        return {
          workspaceId: input.workspaceId,
          timeZone: request.timeZone,
          startDate: input.startDate,
          endDate: input.endDate,
          entries: scan.entries.map((entry) => entryOutput(entry, request.timeZone, members)),
          nextCursor: scan.lastScannedId,
        }
      }),
  )

  server.registerTool(
    'summarize_time',
    {
      title: 'Summarize hours',
      description:
        'Adds up completed time in a date range: total and billable hours, optionally grouped by day, week, client, ' +
        'project, task or user (person). Client groups list their projects, and project groups their tasks. ' +
        'Uses the same rules as the Reports page: members see only their own time; owners and managers see everyone’s.',
      inputSchema: {
        ...rangeAndFilters,
        groupBy: z
          .enum(['day', 'week', 'client', 'project', 'task', 'user'])
          .optional()
          .describe('How to group the time. Leave out for totals only.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access: workspace } = await access(input.workspaceId)
        const request = entryQuery(workspace, input)
        const [scan, members] = await Promise.all([
          scanEntries(firestore, request, { maxMatches: MAX_SUMMARY_ENTRIES + 1, maxScanned: MAX_SUMMARY_SCANNED }),
          input.groupBy === 'user' ? loadMembers(firestore, input.workspaceId) : Promise.resolve([]),
        ])
        // Totals over part of the range would be wrong, so refuse rather than add up what was read.
        if (scan.lastScannedId !== null) {
          throw new ToolInputError('Too many time entries to add up at once. Use a shorter range.')
        }
        const totals = reportTotals(scan.entries)
        const groupBy: SummaryGroupBy | undefined = input.groupBy
        return {
          workspaceId: input.workspaceId,
          timeZone: request.timeZone,
          weekStartsOn: workspace.weekStartsOn,
          startDate: input.startDate,
          endDate: input.endDate,
          totals: {
            entries: totals.count,
            seconds: totals.seconds,
            hours: hours(totals.seconds),
            billableSeconds: totals.billableSeconds,
            billableHours: hours(totals.billableSeconds),
          },
          ...(groupBy
            ? {
                groupBy,
                groups: summarizeReport(scan.entries, groupBy, {
                  userName: (entry) => entryUserName(entry, members, UNKNOWN_USER),
                  dayOf: (entry) => zonedDay(entry.startAt.toMillis(), request.timeZone),
                  labels: LABELS,
                  weekStartsOn: workspace.weekStartsOn,
                }).map(groupOutput),
              }
            : {}),
        }
      }),
  )
}
