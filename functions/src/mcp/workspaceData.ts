// Reads for the MCP tools, made through a Firestore client signed in as the connected user, so firestore.rules
// decide what each role sees. The queries match the web app's, so they use the same indexes.
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  startAfter,
  Timestamp,
  where,
  type DocumentSnapshot,
  type Firestore,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore/lite'
import { matchesFilters, type ReportEntry, type ReportFilters } from '../../../shared/reportSummary'
import { isValidTimeZone } from '../../../shared/zonedDates'

/** A mistake the agent can fix, such as an unknown workspace or a range that is too long. Its message is shown as is. */
export class ToolInputError extends Error {}

export type Role = 'owner' | 'manager' | 'member'

export type WorkspaceAccess = {
  workspaceId: string
  uid: string
  role: Role
  /** Owners and managers read every entry; members only their own, as `canSeeAllEntries` in firestore.rules. */
  canSeeAllEntries: boolean
  /** The member's IANA time zone snapshot, when it has one. */
  timeZone?: string
  weekStartsOn: number
}

function isPermissionDenied(error: unknown): boolean {
  return (error as { code?: unknown })?.code === 'permission-denied'
}

const NOT_A_MEMBER = 'You are not a member of this workspace. Call list_workspaces for the IDs you can use.'

/** The user's role and settings in a workspace, or a `ToolInputError` when they aren't an active member. */
export async function loadAccess(firestore: Firestore, uid: string, workspaceId: string): Promise<WorkspaceAccess> {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId)) throw new ToolInputError(NOT_A_MEMBER)
  let member: DocumentSnapshot
  let workspace: DocumentSnapshot
  try {
    ;[member, workspace] = await Promise.all([
      getDoc(doc(firestore, 'workspaces', workspaceId, 'members', uid)),
      getDoc(doc(firestore, 'workspaces', workspaceId)),
    ])
  } catch (error) {
    if (isPermissionDenied(error)) throw new ToolInputError(NOT_A_MEMBER)
    throw error
  }
  const data = member.data()
  if (!data || !workspace.exists() || data.status === 'removed') throw new ToolInputError(NOT_A_MEMBER)
  const role: Role = data.role === 'owner' || data.role === 'manager' ? data.role : 'member'
  const weekStartsOn = Number(workspace.data()?.weekStartsOn)
  return {
    workspaceId,
    uid,
    role,
    canSeeAllEntries: role === 'owner' || role === 'manager',
    ...(isValidTimeZone(data.timezone) ? { timeZone: data.timezone } : {}),
    weekStartsOn: Number.isInteger(weekStartsOn) && weekStartsOn >= 0 && weekStartsOn <= 6 ? weekStartsOn : 1,
  }
}

export type MemberRecord = {
  uid: string
  displayName: string
  email: string
  role: Role
  active: boolean
}

export async function loadMembers(firestore: Firestore, workspaceId: string): Promise<MemberRecord[]> {
  const snapshot = await getDocs(collection(firestore, 'workspaces', workspaceId, 'members'))
  return snapshot.docs
    .map((member) => {
      const data = member.data()
      return {
        uid: member.id,
        displayName: typeof data.displayName === 'string' ? data.displayName : '',
        email: typeof data.email === 'string' ? data.email : '',
        role: data.role === 'owner' || data.role === 'manager' ? data.role : 'member',
        active: data.status !== 'removed',
      } satisfies MemberRecord
    })
    .sort((a, b) => (a.displayName || a.email).localeCompare(b.displayName || b.email))
}

export type CatalogRecords = {
  clients: { id: string; name: string; archived: boolean }[]
  projects: {
    id: string
    name: string
    clientId: string | null
    description: string
    estimateMinutes: number | null
    archived: boolean
  }[]
  tasks: {
    id: string
    name: string
    projectId: string
    billable: boolean
    estimateMinutes: number | null
    archived: boolean
  }[]
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const optionalId = (value: unknown) => (typeof value === 'string' && value ? value : null)
const minutes = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)

export async function loadCatalog(firestore: Firestore, workspaceId: string): Promise<CatalogRecords> {
  const [clients, projects, tasks] = await Promise.all(
    ['clients', 'projects', 'tasks'].map((group) => getDocs(collection(firestore, 'workspaces', workspaceId, group))),
  )
  return {
    clients: clients.docs
      .map((item) => ({ id: item.id, name: text(item.data().name), archived: item.data().archived === true }))
      .sort(byName),
    projects: projects.docs
      .map((item) => {
        const data = item.data()
        return {
          id: item.id,
          name: text(data.name),
          clientId: optionalId(data.clientId),
          description: text(data.description),
          estimateMinutes: minutes(data.estimateMinutes),
          archived: data.archived === true,
        }
      })
      .sort(byName),
    tasks: tasks.docs
      .map((item) => {
        const data = item.data()
        return {
          id: item.id,
          name: text(data.name),
          projectId: text(data.projectId),
          // Tasks created before the billable flag existed are non-billable, as in the app.
          billable: data.billable === true,
          estimateMinutes: minutes(data.estimateMinutes),
          archived: data.archived === true,
        }
      })
      .sort(byName),
  }
}

/** A completed time entry, as the report tools read it. */
export type EntryRecord = ReportEntry & {
  id: string
  description: string
  startAt: Timestamp
  endAt: Timestamp
}

function toEntry(snapshot: QueryDocumentSnapshot): EntryRecord | null {
  const data = snapshot.data()
  if (!(data.startAt instanceof Timestamp) || !(data.endAt instanceof Timestamp)) return null
  return {
    id: snapshot.id,
    userId: text(data.userId),
    ...(typeof data.userDisplayName === 'string' ? { userDisplayName: data.userDisplayName } : {}),
    description: text(data.description),
    clientId: optionalId(data.clientId),
    clientName: optionalId(data.clientName),
    projectId: optionalId(data.projectId),
    projectName: optionalId(data.projectName),
    taskId: optionalId(data.taskId),
    taskName: optionalId(data.taskName),
    billable: data.billable === true,
    startAt: data.startAt,
    endAt: data.endAt,
  }
}

export type EntryQuery = {
  access: WorkspaceAccess
  /** Epoch milliseconds: the start of the first day and the exclusive end of the last. */
  range: [number, number]
  filters: Omit<ReportFilters, 'startDay' | 'endDay'>
}

/** Firestore reads per batch, as the Reports page uses. */
const BATCH_SIZE = 250

export type ScanResult = {
  entries: EntryRecord[]
  /** The last entry looked at, when more may follow; pass it back as `after` to continue. */
  lastScannedId: string | null
}

/**
 * Reads completed entries in the range, newest first, keeping those that match the filters. Stops once `maxMatches`
 * entries match or `maxScanned` documents have been read, whichever comes first. Running timers are left out, as
 * on the Reports page.
 */
export async function scanEntries(
  firestore: Firestore,
  { access, range, filters }: EntryQuery,
  { maxMatches, maxScanned, after }: { maxMatches: number; maxScanned: number; after?: string },
): Promise<ScanResult> {
  // Members may only query their own entries; the rules refuse a query that could return anyone else's.
  const userId = access.canSeeAllEntries ? filters.userId : access.uid
  const entriesRef = collection(firestore, 'workspaces', access.workspaceId, 'timeEntries')
  let cursor: DocumentSnapshot | undefined
  if (after) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(after))
      throw new ToolInputError('The cursor is not valid. Start again without it.')
    cursor = await getDoc(doc(entriesRef, after)).catch((error: unknown) => {
      if (isPermissionDenied(error)) throw new ToolInputError('The cursor is not valid. Start again without it.')
      throw error
    })
    if (!cursor.exists()) throw new ToolInputError('The cursor’s entry was deleted. Start again without a cursor.')
  }

  const entries: EntryRecord[] = []
  let scanned = 0
  for (;;) {
    const constraints: QueryConstraint[] = [
      where('startAt', '>=', Timestamp.fromMillis(range[0])),
      where('startAt', '<', Timestamp.fromMillis(range[1])),
      orderBy('startAt', 'desc'),
    ]
    if (userId) constraints.push(where('userId', '==', userId))
    if (cursor) constraints.push(startAfter(cursor))
    const batchSize = Math.min(BATCH_SIZE, maxScanned - scanned)
    constraints.push(limit(batchSize))
    const snapshot = await getDocs(query(entriesRef, ...constraints))
    for (const document of snapshot.docs) {
      scanned += 1
      cursor = document
      const entry = toEntry(document)
      if (entry && matchesFilters(entry, filters)) entries.push(entry)
      if (entries.length >= maxMatches) return { entries, lastScannedId: document.id }
    }
    if (snapshot.docs.length < batchSize) return { entries, lastScannedId: null }
    if (scanned >= maxScanned) return { entries, lastScannedId: cursor?.id ?? null }
  }
}
