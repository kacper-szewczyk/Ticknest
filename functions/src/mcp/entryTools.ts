// MCP tools that add and edit time: completed entries and the running timer. They act as the connected user and
// write the way the web app does, so an entry made here looks the same in the app:
// - completed entries go through `saveManualEntry`, the logic behind the `saveManualTimeEntry` callable, called
//   in-process because App Check can block an HTTP call to the callable;
// - the timer is written by the Firestore client signed in as the user, so firestore.rules check it as they check
//   the app's timer bar (`startAt == request.time`, the `getAfter()` checks).
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore as getAdminFirestore, Timestamp as AdminTimestamp } from 'firebase-admin/firestore'
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  type DocumentData,
  type Firestore,
} from 'firebase/firestore/lite'
import { z } from 'zod'
import { isValidTimeZone, zonedDateTime, zonedInstant } from '../../../shared/zonedDates'
import { saveManualEntry } from '../timeEntries/manualEntry'
import { stopIfPastMidnight } from '../timers/autoStop'
import { endOfZonedDay, resolveTimeZone } from '../timers/midnight'
import { run } from './results'
import type { ToolContext } from './tools'
import { loadAccess, ToolInputError, type WorkspaceAccess } from './workspaceData'

const MAX_DESCRIPTION_LENGTH = 500
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

const workspaceId = z.string().describe('A workspace ID from list_workspaces.')
const timeZone = z
  .string()
  .optional()
  .describe(
    'IANA time zone, such as Europe/Warsaw, that times without an offset are read in and results are shown in. ' +
      'Defaults to yours in the workspace, else UTC.',
  )
const time = (what: string) =>
  z
    .string()
    .describe(`${what}: "YYYY-MM-DD HH:mm" in timeZone, or ISO 8601 with an offset, such as 2026-11-04T09:30:00+01:00.`)
const description = z.string().max(MAX_DESCRIPTION_LENGTH).describe('What the time was spent on.')
const workFields = {
  clientId: z.string().nullable().optional().describe('A client ID from list_catalog, or null for none.'),
  projectId: z
    .string()
    .nullable()
    .optional()
    .describe('A project ID from list_catalog, or null for none. Sets the client to the project’s when it has one.'),
  taskId: z
    .string()
    .nullable()
    .optional()
    .describe('A task ID from list_catalog, or null for none. Sets the project to the task’s.'),
  billable: z.boolean().optional().describe('Whether the time is billable. Defaults to the task’s billable setting.'),
}

type WorkInput = { clientId?: string | null; projectId?: string | null; taskId?: string | null; billable?: boolean }

/** The client, project and task of an entry, with the name snapshots stored next to the IDs. */
type Work = {
  clientId: string | null
  clientName: string | null
  projectId: string | null
  projectName: string | null
  taskId: string | null
  taskName: string | null
  billable: boolean
}

const NO_WORK: Work = {
  clientId: null,
  clientName: null,
  projectId: null,
  projectName: null,
  taskId: null,
  taskName: null,
  billable: false,
}

const optionalText = (value: unknown) => (typeof value === 'string' && value ? value : null)

function workOf(data: DocumentData): Work {
  return {
    clientId: optionalText(data.clientId),
    clientName: optionalText(data.clientName),
    projectId: optionalText(data.projectId),
    projectName: optionalText(data.projectName),
    taskId: optionalText(data.taskId),
    taskName: optionalText(data.taskName),
    billable: data.billable === true,
  }
}

type CatalogItem = {
  id: string
  name: string
  archived: boolean
  clientId?: string | null
  projectId?: string
  billable?: boolean
}

async function loadItem(
  firestore: Firestore,
  workspace: string,
  group: 'clients' | 'projects' | 'tasks',
  id: string,
): Promise<CatalogItem> {
  const kind = group.slice(0, -1)
  if (!ID_PATTERN.test(id)) throw new ToolInputError(`There is no ${kind} with ID ${id}. Call list_catalog for IDs.`)
  const snapshot = await getDoc(doc(firestore, 'workspaces', workspace, group, id))
  const data = snapshot.data()
  if (!data || typeof data.name !== 'string') {
    throw new ToolInputError(`There is no ${kind} with ID ${id}. Call list_catalog for IDs.`)
  }
  return {
    id,
    name: data.name,
    archived: data.archived !== false,
    clientId: optionalText(data.clientId),
    projectId: typeof data.projectId === 'string' ? data.projectId : undefined,
    billable: data.billable === true,
  }
}

/**
 * Works out the client, project and task an entry ends up with: `input` applied over `current`. A new task brings
 * its project and a new project its client, so an agent can pass the most specific ID alone. Checks every reference
 * exists and belongs to its parent. A changed reference must be active; so must an unchanged one when
 * `requireActive`, because firestore.rules check every reference of a running timer. Otherwise an unchanged
 * reference keeps its stored name even if the item was archived or deleted since, as `saveManualEntry` keeps it.
 */
async function resolveWork(
  firestore: Firestore,
  workspace: string,
  input: WorkInput,
  current: Work,
  requireActive: boolean,
): Promise<Work> {
  const load = async (group: 'clients' | 'projects' | 'tasks', id: string | null, isChanged: boolean) => {
    if (!id) return null
    try {
      return await loadItem(firestore, workspace, group, id)
    } catch (error) {
      if (isChanged || requireActive || !(error instanceof ToolInputError)) throw error
      return null
    }
  }

  let taskId = input.taskId !== undefined ? input.taskId : current.taskId
  let projectId = input.projectId !== undefined ? input.projectId : current.projectId
  let clientId = input.clientId !== undefined ? input.clientId : current.clientId

  const task = await load('tasks', taskId, taskId !== current.taskId)
  if (task && taskId !== current.taskId && input.projectId === undefined) projectId = task.projectId ?? null
  // A project change that leaves the task out drops the old project's task.
  if (input.taskId === undefined && projectId !== current.projectId) taskId = null
  const keptTask = taskId ? task : null

  const project = await load('projects', projectId, projectId !== current.projectId)
  if (project?.clientId && projectId !== current.projectId && input.clientId === undefined) {
    clientId = project.clientId
  }
  const client = await load('clients', clientId, clientId !== current.clientId)

  if (keptTask && keptTask.projectId !== projectId) {
    throw new ToolInputError(
      `Task ${keptTask.name} belongs to another project (${keptTask.projectId}). Leave out projectId or pass that one.`,
    )
  }
  if (project?.clientId && project.clientId !== clientId) {
    throw new ToolInputError(
      `Project ${project.name} belongs to another client (${project.clientId}). Leave out clientId or pass that one.`,
    )
  }
  const changed = {
    client: clientId !== current.clientId,
    project: projectId !== current.projectId,
    task: taskId !== current.taskId,
  }
  for (const [item, isChanged] of [
    [client, changed.client],
    [project, changed.project],
    [keptTask, changed.task],
  ] as const) {
    if (item?.archived && (isChanged || requireActive)) {
      throw new ToolInputError(`${item.name} is archived. Choose an active item, or ask the owner to unarchive it.`)
    }
  }

  // Picking a task applies its billable default, as in the app.
  const billable = input.billable ?? (keptTask && changed.task ? keptTask.billable === true : current.billable)
  const name = (id: string | null, item: CatalogItem | null, isChanged: boolean, stored: string | null) => {
    if (!id) return null
    return item && (isChanged || requireActive) ? item.name.slice(0, 100) : stored
  }
  return {
    clientId,
    clientName: name(clientId, client, changed.client, current.clientName),
    projectId,
    projectName: name(projectId, project, changed.project, current.projectName),
    taskId,
    taskName: name(taskId, keptTask, changed.task, current.taskName),
    billable,
  }
}

function resolveZone(access: WorkspaceAccess, input: string | undefined): string {
  if (input !== undefined && !isValidTimeZone(input)) {
    throw new ToolInputError(`${input} is not an IANA time zone, such as Europe/Warsaw or America/New_York.`)
  }
  return input ?? access.timeZone ?? 'UTC'
}

const OFFSET_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/
const LOCAL_TIME = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/

/** Reads a time the agent passed, either with an offset or as wall-clock time in `zone`. */
function parseTime(value: string, zone: string, field: string): number {
  const trimmed = value.trim()
  if (OFFSET_TIME.test(trimmed)) {
    const instant = Date.parse(trimmed)
    if (Number.isFinite(instant)) return instant
  }
  const local = LOCAL_TIME.exec(trimmed)
  if (local) {
    const instant = zonedInstant(local[1], local[2], zone)
    if (instant !== null) return instant
    throw new ToolInputError(`${field} ${trimmed} does not exist in ${zone}, for example because clocks moved forward.`)
  }
  throw new ToolInputError(
    `${field} must be "YYYY-MM-DD HH:mm" or ISO 8601 with an offset, such as 2026-11-04T09:30:00+01:00.`,
  )
}

function cleanDescription(value: string | undefined, fallback: string): string {
  const text = value === undefined ? fallback : value.trim()
  if (text.length > MAX_DESCRIPTION_LENGTH) {
    throw new ToolInputError(`The description can be at most ${MAX_DESCRIPTION_LENGTH} characters.`)
  }
  return text
}

/** An entry as the tools return it, in the same shape as list_time_entries where the fields overlap. */
function entryOutput(id: string, data: DocumentData, zone: string) {
  const startMs = data.startAt instanceof Timestamp ? data.startAt.toMillis() : null
  const endMs = data.endAt instanceof Timestamp ? data.endAt.toMillis() : null
  const seconds = startMs !== null ? Math.max(0, Math.floor(((endMs ?? Date.now()) - startMs) / 1000)) : 0
  return {
    id,
    userId: typeof data.userId === 'string' ? data.userId : '',
    description: typeof data.description === 'string' ? data.description : '',
    ...workOf(data),
    start: startMs !== null ? zonedDateTime(startMs, zone) : null,
    end: endMs !== null ? zonedDateTime(endMs, zone) : null,
    startAt: startMs !== null ? new Date(startMs).toISOString() : null,
    endAt: endMs !== null ? new Date(endMs).toISOString() : null,
    running: endMs === null,
    ...(data.autoStopped === true ? { autoStopped: true } : {}),
    durationSeconds: seconds,
    hours: Math.round(seconds / 36) / 100,
  }
}

function isPermissionDenied(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 'permission-denied'
}

async function readEntry(firestore: Firestore, workspace: string, entryId: string): Promise<DocumentData> {
  const missing = `There is no time entry with ID ${entryId} that you can see. Call list_time_entries for IDs.`
  if (!ID_PATTERN.test(entryId)) throw new ToolInputError(missing)
  try {
    const data = (await getDoc(doc(firestore, 'workspaces', workspace, 'timeEntries', entryId))).data()
    if (!data) throw new ToolInputError(missing)
    return data
  } catch (error) {
    if (isPermissionDenied(error)) throw new ToolInputError(missing)
    throw error
  }
}

/** The name new entries are signed with, as the web app and the callable sign them. */
async function authorName(uid: string): Promise<string> {
  const user = await getAuth().getUser(uid)
  return user.displayName?.trim() || user.email || uid
}

/**
 * Stops the user's timer if its start day has ended, as the scheduled auto-stop would on its next run, so tools see
 * the timer the way the app will show it. Returns the auto-stopped entry's ID, if any.
 */
async function applyDueAutoStop(access: WorkspaceAccess): Promise<string | null> {
  const db = getAdminFirestore()
  const active = await db.doc(`workspaces/${access.workspaceId}/activeTimers/${access.uid}`).get()
  const entryId: unknown = active.data()?.entryId
  if (!active.exists || typeof entryId !== 'string') return null
  return (await stopIfPastMidnight(db, active, Date.now())) === 'stopped' ? entryId : null
}

function activeTimerRef(firestore: Firestore, access: WorkspaceAccess) {
  return doc(firestore, 'workspaces', access.workspaceId, 'activeTimers', access.uid)
}

const ALREADY_RUNNING =
  'You already have a running timer in this workspace. Stop it with stop_timer before starting another.'

/** Starts a timer as the app's timer bar does: the entry and the active timer in one transaction. */
async function startTimer(
  firestore: Firestore,
  access: WorkspaceAccess,
  details: Work & { description: string },
  zone: string,
): Promise<string> {
  await applyDueAutoStop(access)
  const activeRef = activeTimerRef(firestore, access)
  if ((await getDoc(activeRef)).exists()) throw new ToolInputError(ALREADY_RUNNING)
  const entriesRef = collection(firestore, 'workspaces', access.workspaceId, 'timeEntries')
  const later = await getDocs(
    query(
      entriesRef,
      where('userId', '==', access.uid),
      where('endAt', '>', Timestamp.now()),
      orderBy('endAt'),
      limit(1),
    ),
  )
  if (!later.empty) {
    throw new ToolInputError(
      'You have an entry that ends later than now, so a timer started now would overlap it. Edit that entry first.',
    )
  }
  const entryRef = doc(entriesRef)
  const userDisplayName = (await authorName(access.uid)).slice(0, 320)
  await runTransaction(firestore, async (transaction) => {
    if ((await transaction.get(activeRef)).exists()) throw new ToolInputError(ALREADY_RUNNING)
    transaction.set(entryRef, {
      userId: access.uid,
      userDisplayName,
      ...details,
      startAt: serverTimestamp(),
      // The timer is stopped automatically at the end of its start day in this time zone.
      startTimeZone: zone,
      endAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    transaction.set(activeRef, { entryId: entryRef.id, startAt: serverTimestamp() })
  })
  return entryRef.id
}

async function timerOutput(firestore: Firestore, access: WorkspaceAccess, entryId: string, zone: string) {
  const data = await readEntry(firestore, access.workspaceId, entryId)
  const startMs = data.startAt instanceof Timestamp ? data.startAt.toMillis() : Date.now()
  const stopsAt = endOfZonedDay(startMs, resolveTimeZone(data.startTimeZone, access.timeZone))
  return {
    ...entryOutput(entryId, data, zone),
    ...(data.endAt === null ? { autoStopAt: new Date(stopsAt).toISOString() } : {}),
  }
}

export function registerEntryTools(server: McpServer, context: ToolContext): void {
  const open = async (id: string) => {
    const firestore = await context.firestore()
    return { firestore, access: await loadAccess(firestore, context.uid, id) }
  }

  server.registerTool(
    'log_time_entry',
    {
      title: 'Log time',
      description:
        'Adds a completed time entry for you, as the Add time form in the app does. Fails if the time overlaps ' +
        'another of your entries or your running timer. To time work as it happens, use start_timer instead.',
      inputSchema: {
        workspaceId,
        start: time('When the work started'),
        end: time('When it ended'),
        description: description.optional(),
        ...workFields,
        timeZone,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        const startAt = parseTime(input.start, zone, 'start')
        const endAt = parseTime(input.end, zone, 'end')
        const work = await resolveWork(firestore, access.workspaceId, input, NO_WORK, false)
        const entryId = await saveManualEntry(
          getAdminFirestore(),
          { uid: context.uid, displayName: await authorName(context.uid) },
          {
            workspaceId: access.workspaceId,
            entryId: null,
            description: cleanDescription(input.description, ''),
            clientId: work.clientId,
            projectId: work.projectId,
            taskId: work.taskId,
            billable: work.billable,
            startAt: AdminTimestamp.fromMillis(startAt),
            endAt: AdminTimestamp.fromMillis(endAt),
          },
        )
        const data = await readEntry(firestore, access.workspaceId, entryId)
        return { workspaceId: access.workspaceId, timeZone: zone, entry: entryOutput(entryId, data, zone) }
      }),
  )

  server.registerTool(
    'edit_time_entry',
    {
      title: 'Edit a time entry',
      description:
        'Changes a completed time entry. Pass only the fields to change. You can edit your own entries; the ' +
        'workspace owner can edit anyone’s. To change the running timer, use update_timer.',
      inputSchema: {
        workspaceId,
        entryId: z.string().describe('An entry ID from list_time_entries.'),
        start: time('New start').optional(),
        end: time('New end').optional(),
        description: description.optional(),
        ...workFields,
        timeZone,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        const existing = await readEntry(firestore, access.workspaceId, input.entryId)
        if (!(existing.startAt instanceof Timestamp) || !(existing.endAt instanceof Timestamp)) {
          throw new ToolInputError('This entry is a running timer. Change it with update_timer, or stop it first.')
        }
        if (existing.userId !== context.uid && access.role !== 'owner') {
          throw new ToolInputError('You can only edit your own time entries. The workspace owner can edit anyone’s.')
        }
        const work = await resolveWork(firestore, access.workspaceId, input, workOf(existing), false)
        const startAt = input.start === undefined ? existing.startAt.toMillis() : parseTime(input.start, zone, 'start')
        const endAt = input.end === undefined ? existing.endAt.toMillis() : parseTime(input.end, zone, 'end')
        await saveManualEntry(
          getAdminFirestore(),
          { uid: context.uid, displayName: await authorName(context.uid) },
          {
            workspaceId: access.workspaceId,
            entryId: input.entryId,
            description: cleanDescription(input.description, String(existing.description ?? '')),
            clientId: work.clientId,
            projectId: work.projectId,
            taskId: work.taskId,
            billable: work.billable,
            startAt: AdminTimestamp.fromMillis(startAt),
            endAt: AdminTimestamp.fromMillis(endAt),
          },
        )
        const data = await readEntry(firestore, access.workspaceId, input.entryId)
        return { workspaceId: access.workspaceId, timeZone: zone, entry: entryOutput(input.entryId, data, zone) }
      }),
  )

  server.registerTool(
    'get_timer',
    {
      title: 'Get the running timer',
      description:
        'Shows your running timer in a workspace, if any: what it is for, when it started and how long it has run. ' +
        'Timers stop automatically at the end of the day they started (autoStopAt).',
      inputSchema: { workspaceId, timeZone },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        const active = (await getDoc(activeTimerRef(firestore, access))).data()
        if (!active || typeof active.entryId !== 'string') {
          return { workspaceId: access.workspaceId, timeZone: zone, running: false }
        }
        return {
          workspaceId: access.workspaceId,
          timeZone: zone,
          running: true,
          timer: await timerOutput(firestore, access, active.entryId, zone),
        }
      }),
  )

  server.registerTool(
    'start_timer',
    {
      title: 'Start a timer',
      description:
        'Starts a timer for you now, as the app’s timer bar does. You can have one running timer per workspace. ' +
        'It stops automatically at the end of the day in timeZone.',
      inputSchema: { workspaceId, description: description.optional(), ...workFields, timeZone },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        const work = await resolveWork(firestore, access.workspaceId, input, NO_WORK, true)
        const entryId = await startTimer(
          firestore,
          access,
          { ...work, description: cleanDescription(input.description, '') },
          zone,
        )
        return {
          workspaceId: access.workspaceId,
          timeZone: zone,
          timer: await timerOutput(firestore, access, entryId, zone),
        }
      }),
  )

  server.registerTool(
    'continue_time_entry',
    {
      title: 'Continue a time entry',
      description:
        'Starts a timer now with the description, client, project, task and billable setting of an earlier entry, ' +
        'as Continue does in the app.',
      inputSchema: {
        workspaceId,
        entryId: z.string().describe('The entry to continue, an ID from list_time_entries.'),
        timeZone,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        const entry = await readEntry(firestore, access.workspaceId, input.entryId)
        const previous = workOf(entry)
        const work = await resolveWork(
          firestore,
          access.workspaceId,
          { clientId: previous.clientId, projectId: previous.projectId, taskId: previous.taskId },
          { ...NO_WORK, billable: previous.billable },
          true,
        )
        const entryId = await startTimer(
          firestore,
          access,
          { ...work, description: typeof entry.description === 'string' ? entry.description : '' },
          zone,
        )
        return {
          workspaceId: access.workspaceId,
          timeZone: zone,
          timer: await timerOutput(firestore, access, entryId, zone),
        }
      }),
  )

  server.registerTool(
    'update_timer',
    {
      title: 'Change the running timer',
      description:
        'Changes the description, client, project, task or billable setting of your running timer. Pass only the ' +
        'fields to change. Its start time can be changed once it is stopped, with edit_time_entry.',
      inputSchema: { workspaceId, description: description.optional(), ...workFields, timeZone },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        const autoStopped = await applyDueAutoStop(access)
        const active = (await getDoc(activeTimerRef(firestore, access))).data()
        if (!active || typeof active.entryId !== 'string') {
          throw new ToolInputError(
            autoStopped
              ? `Your timer stopped automatically at the end of its day. Change it with edit_time_entry (entry ${autoStopped}).`
              : 'You have no running timer in this workspace.',
          )
        }
        const entry = await readEntry(firestore, access.workspaceId, active.entryId)
        const work = await resolveWork(firestore, access.workspaceId, input, workOf(entry), true)
        await updateDoc(doc(firestore, 'workspaces', access.workspaceId, 'timeEntries', active.entryId), {
          ...work,
          description: cleanDescription(input.description, String(entry.description ?? '')),
          updatedAt: serverTimestamp(),
        })
        return {
          workspaceId: access.workspaceId,
          timeZone: zone,
          timer: await timerOutput(firestore, access, active.entryId, zone),
        }
      }),
  )

  server.registerTool(
    'stop_timer',
    {
      title: 'Stop the timer',
      description: 'Stops your running timer now and returns the completed entry.',
      inputSchema: { workspaceId, timeZone },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) =>
      run(async () => {
        const { firestore, access } = await open(input.workspaceId)
        const zone = resolveZone(access, input.timeZone)
        // A timer whose day has ended stops at the end of that day, as the scheduled auto-stop stops it.
        const autoStopped = await applyDueAutoStop(access)
        if (autoStopped) {
          const data = await readEntry(firestore, access.workspaceId, autoStopped)
          return { workspaceId: access.workspaceId, timeZone: zone, entry: entryOutput(autoStopped, data, zone) }
        }
        const activeRef = activeTimerRef(firestore, access)
        const active = (await getDoc(activeRef)).data()
        if (!active || typeof active.entryId !== 'string') {
          throw new ToolInputError('You have no running timer in this workspace.')
        }
        const entryRef = doc(firestore, 'workspaces', access.workspaceId, 'timeEntries', active.entryId)
        await runTransaction(firestore, async (transaction) => {
          const [entry, current] = await Promise.all([transaction.get(entryRef), transaction.get(activeRef)])
          if (!entry.exists() || current.data()?.entryId !== active.entryId) {
            throw new ToolInputError('This timer is no longer running. Call get_timer to see the current one.')
          }
          transaction.update(entryRef, { endAt: serverTimestamp(), updatedAt: serverTimestamp() })
          transaction.delete(activeRef)
        })
        const data = await readEntry(firestore, access.workspaceId, active.entryId)
        return { workspaceId: access.workspaceId, timeZone: zone, entry: entryOutput(active.entryId, data, zone) }
      }),
  )
}
