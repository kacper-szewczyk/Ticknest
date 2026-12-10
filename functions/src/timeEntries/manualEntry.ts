import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore'
import { appError } from '../errors'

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
 * Throws an `appError` whose `details.reason` the web app translates.
 */
export async function saveManualEntry(db: Firestore, author: EntryAuthor, input: ManualEntryInput): Promise<string> {
  const { workspaceId, entryId, description, clientId, projectId, taskId, billable, startAt, endAt } = input
  if (endAt.toMillis() <= startAt.toMillis()) {
    throw appError('invalid-argument', 'endNotAfterStart')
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
        throw appError('permission-denied', 'notWorkspaceMember')
      }
      const existingData = existing?.data()
      if (existing && (!existing.exists || !existingData)) {
        throw appError('not-found', 'entryNotFound')
      }
      if (existingData && !(existingData.endAt instanceof Timestamp)) {
        throw appError('failed-precondition', 'stopTimerBeforeEditing')
      }
      const userId = existingData ? (existingData.userId as string) : author.uid
      if (userId !== author.uid && caller.data()?.role !== 'owner') {
        throw appError('permission-denied', 'ownEntriesOnly')
      }

      // An unchanged reference keeps its stored snapshot even if the catalog item was archived later.
      async function resolveRef(collectionName: string, id: string | null, idField: string, nameField: string) {
        if (id === null) return { ref: { id: null, name: null } satisfies CatalogRef, item: null, isNew: false }
        if (existingData && existingData[idField] === id) {
          return { ref: { id, name: (existingData[nameField] as string | null) ?? null }, item: null, isNew: false }
        }
        const item = (await transaction.get(workspaceRef.collection(collectionName).doc(id))).data()
        if (!item || item.archived !== false || typeof item.name !== 'string') {
          throw appError('failed-precondition', 'activeWorkRequired')
        }
        return { ref: { id, name: item.name.slice(0, 100) }, item, isNew: true }
      }
      const [client, project, task] = await Promise.all([
        resolveRef('clients', clientId, 'clientId', 'clientName'),
        resolveRef('projects', projectId, 'projectId', 'projectName'),
        resolveRef('tasks', taskId, 'taskId', 'taskName'),
      ])
      if (project.isNew && project.item?.clientId != null && project.item.clientId !== clientId) {
        throw appError('failed-precondition', 'projectClientMismatch')
      }
      if (task.isNew && task.item?.projectId !== projectId) {
        throw appError('failed-precondition', 'taskProjectMismatch')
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
        throw appError('failed-precondition', 'overlapsEntry')
      }
      const activeStartAt = active.data()?.startAt
      if (activeStartAt instanceof Timestamp && endAt.toMillis() > activeStartAt.toMillis()) {
        throw appError('failed-precondition', 'overlapsTimer')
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
      throw appError('aborted', 'entriesChangedConcurrently')
    }
    throw error
  }

  return entryRef.id
}
