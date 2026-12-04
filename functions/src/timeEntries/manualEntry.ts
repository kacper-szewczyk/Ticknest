import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore'
import { HttpsError } from 'firebase-functions/v2/https'

type CatalogRef = { id: string | null; name: string | null }

/** Who is saving the entry. New entries are always theirs; `displayName` is snapshotted on them. */
export type EntryAuthor = { uid: string; displayName: string }

export type ManualEntryInput = {
  workspaceId: string
  /** The entry to edit, or `null` to add one. */
  entryId: string | null
  description: string
  clientId: string | null
  projectId: string | null
  taskId: string | null
  billable: boolean
  startAt: Timestamp
  endAt: Timestamp
}

function isAbortedError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && 'code' in error && (error.code === 10 || error.code === 'aborted')
  )
}

/**
 * Adds or edits a completed time entry: the logic behind the `saveManualTimeEntry` callable, shared with the MCP
 * tools. Checks the caller's membership and role, the catalog references and overlaps with other entries and the
 * running timer, all in the transaction that writes. Owners may edit anyone's entry; everyone else only their own.
 * Throws `HttpsError` with a message that can be shown as is.
 */
export async function saveManualEntry(db: Firestore, author: EntryAuthor, input: ManualEntryInput): Promise<string> {
  const { workspaceId, entryId, description, clientId, projectId, taskId, billable, startAt, endAt } = input
  if (endAt.toMillis() <= startAt.toMillis()) {
    throw new HttpsError('invalid-argument', 'The end time must be later than the start time.')
  }

  const workspaceRef = db.collection('workspaces').doc(workspaceId)
  const callerRef = workspaceRef.collection('members').doc(author.uid)
  const entriesRef = workspaceRef.collection('timeEntries')
  const entryRef = entryId ? entriesRef.doc(entryId) : entriesRef.doc()

  try {
    await db.runTransaction(async (transaction) => {
      const [caller, existing] = await Promise.all([
        transaction.get(callerRef),
        entryId ? transaction.get(entryRef) : Promise.resolve(null),
      ])
      if (!caller.exists || caller.data()?.status === 'removed') {
        throw new HttpsError('permission-denied', 'You are not a member of this workspace.')
      }
      const existingData = existing?.data()
      if (existing && (!existing.exists || !existingData)) {
        throw new HttpsError('not-found', 'This time entry no longer exists.')
      }
      if (existingData && !(existingData.endAt instanceof Timestamp)) {
        throw new HttpsError('failed-precondition', 'Stop the running timer before editing its entry.')
      }
      const userId = existingData ? (existingData.userId as string) : author.uid
      if (userId !== author.uid && caller.data()?.role !== 'owner') {
        throw new HttpsError('permission-denied', 'You can only edit your own time entries.')
      }

      // An unchanged reference keeps its stored snapshot even if the catalog item was archived later.
      async function resolveRef(collectionName: string, id: string | null, idField: string, nameField: string) {
        if (id === null) return { ref: { id: null, name: null } satisfies CatalogRef, item: null, isNew: false }
        if (existingData && existingData[idField] === id) {
          return { ref: { id, name: (existingData[nameField] as string | null) ?? null }, item: null, isNew: false }
        }
        const item = (await transaction.get(workspaceRef.collection(collectionName).doc(id))).data()
        if (!item || item.archived !== false || typeof item.name !== 'string') {
          throw new HttpsError('failed-precondition', 'Choose an active client, project, and task.')
        }
        return { ref: { id, name: item.name.slice(0, 100) }, item, isNew: true }
      }
      const [client, project, task] = await Promise.all([
        resolveRef('clients', clientId, 'clientId', 'clientName'),
        resolveRef('projects', projectId, 'projectId', 'projectName'),
        resolveRef('tasks', taskId, 'taskId', 'taskName'),
      ])
      if (project.isNew && project.item?.clientId != null && project.item.clientId !== clientId) {
        throw new HttpsError('failed-precondition', 'This project belongs to a different client.')
      }
      if (task.isNew && task.item?.projectId !== projectId) {
        throw new HttpsError('failed-precondition', 'This task belongs to a different project.')
      }

      const lockRef = workspaceRef.collection('timeEntryLocks').doc(userId)
      const activeRef = workspaceRef.collection('activeTimers').doc(userId)
      const [, active, overlapping] = await Promise.all([
        transaction.get(lockRef),
        transaction.get(activeRef),
        transaction.get(
          entriesRef.where('userId', '==', userId).where('endAt', '>', startAt).where('startAt', '<', endAt),
        ),
      ])
      if (overlapping.docs.some((entry) => entry.id !== entryRef.id)) {
        throw new HttpsError(
          'failed-precondition',
          'This time overlaps another entry for this user. Adjust the start or end time.',
        )
      }
      const activeStartAt = active.data()?.startAt
      if (activeStartAt instanceof Timestamp && endAt.toMillis() > activeStartAt.toMillis()) {
        throw new HttpsError(
          'failed-precondition',
          'This time overlaps the user’s running timer. Stop the timer or choose a different time.',
        )
      }

      const now = FieldValue.serverTimestamp()
      const values = {
        description,
        clientId: client.ref.id,
        clientName: client.ref.name,
        projectId: project.ref.id,
        projectName: project.ref.name,
        taskId: task.ref.id,
        taskName: task.ref.name,
        billable,
        startAt,
        endAt,
        updatedAt: now,
      }
      transaction.set(lockRef, { updatedAt: now })
      if (existingData) {
        // A changed end time replaces the automatic one, so the entry no longer counts as auto-stopped.
        const isAutoStopReplaced =
          existingData.autoStopped === true && !(existingData.endAt as Timestamp).isEqual(endAt)
        transaction.update(entryRef, isAutoStopReplaced ? { ...values, autoStopped: FieldValue.delete() } : values)
      } else {
        transaction.create(entryRef, {
          ...values,
          userId,
          userDisplayName: author.displayName.slice(0, 320),
          createdAt: now,
        })
      }
    })
  } catch (error) {
    if (isAbortedError(error)) {
      throw new HttpsError(
        'aborted',
        'Another change to these time entries was saved at the same moment. Try saving again.',
      )
    }
    throw error
  }

  return entryRef.id
}
