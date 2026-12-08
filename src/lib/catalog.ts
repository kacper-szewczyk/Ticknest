import {
  collection,
  deleteField,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore'
import {
  readClientBilling,
  readPersonBillingDetails,
  type ClientBilling,
  type PersonBillingDetails,
} from './clientBilling'
import { db } from './firebase'
import { DEFAULT_PROJECT_COLOR } from './projectColors'

/** `billing` is set only for clients with billing details (the `invoicing` feature). */
export type Client = { id: string; name: string; archived: boolean; billing?: ClientBilling }
export type Project = {
  id: string
  name: string
  clientId: string | null
  description: string
  color: string
  estimateMinutes: number | null
  archived: boolean
}
export type Task = {
  id: string
  name: string
  projectId: string
  estimateMinutes: number | null
  billable: boolean
  archived: boolean
}
export type Catalog = { clients: Client[]; projects: Project[]; tasks: Task[] }
export type CatalogInput = {
  name: string
  clientId?: string | null
  projectId?: string
  description?: string
  color?: string
  estimateMinutes?: number | null
  billable?: boolean
  /**
   * A client's billing details: the `billing` map and, for a private person, their details. `null` removes them;
   * leave it out to keep what is stored.
   */
  billing?: { billing: ClientBilling; person: PersonBillingDetails | null } | null
}

const path = (workspaceId: string, group: string) => collection(db, 'workspaces', workspaceId, group)
const records = <T extends { id: string }>(snapshot: {
  docs: Array<{ id: string; data(): Record<string, unknown> }>
}) => snapshot.docs.map((item) => ({ id: item.id, ...item.data() }) as T)

export function subscribeToCatalog(
  workspaceId: string,
  onChange: (catalog: Catalog) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  const catalog: Catalog = { clients: [], projects: [], tasks: [] }
  const groups = ['clients', 'projects', 'tasks'] as const
  const loaded = new Set<(typeof groups)[number]>()
  const stops = groups.map((group) =>
    onSnapshot(
      path(workspaceId, group),
      (snapshot) => {
        if (group === 'clients') {
          catalog.clients = records<Client>(snapshot).map(({ billing, ...client }) => {
            const read = readClientBilling(billing)
            return read ? { ...client, billing: read } : client
          })
        } else if (group === 'projects') catalog.projects = records<Project>(snapshot)
        // Tasks created before the billable flag existed are non-billable.
        else catalog.tasks = records<Task>(snapshot).map((task) => ({ ...task, billable: task.billable === true }))
        loaded.add(group)
        // Report only complete catalogs, so an empty list really means "none yet" rather than "still loading".
        if (loaded.size === groups.length) onChange({ ...catalog })
      },
      onError,
    ),
  )
  return () => stops.forEach((stop) => stop())
}

export async function saveCatalogRecord(
  workspaceId: string,
  group: 'clients' | 'projects' | 'tasks',
  input: CatalogInput,
  existing?: { id: string },
): Promise<string> {
  const name = input.name.trim()
  if (!name || name.length > 120) throw new Error('Names must be between 1 and 120 characters.')
  const ref = existing ? doc(path(workspaceId, group), existing.id) : doc(path(workspaceId, group))
  if (group === 'clients' && input.billing !== undefined) {
    await saveClientWithBilling(workspaceId, ref.id, name, input.billing, !!existing)
    return ref.id
  }
  const fields =
    group === 'clients'
      ? { name }
      : group === 'projects'
        ? {
            name,
            clientId: input.clientId || null,
            description: (input.description ?? '').trim(),
            color: input.color || DEFAULT_PROJECT_COLOR,
            estimateMinutes: input.estimateMinutes ?? null,
          }
        : {
            name,
            projectId: input.projectId ?? '',
            estimateMinutes: input.estimateMinutes ?? null,
            billable: input.billable ?? false,
          }
  if (existing) await updateDoc(ref, { ...fields, updatedAt: serverTimestamp() })
  else await setDoc(ref, { ...fields, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
  return ref.id
}

export async function setCatalogArchived(
  workspaceId: string,
  group: 'clients' | 'projects' | 'tasks',
  id: string,
  archived: boolean,
): Promise<void> {
  await updateDoc(doc(path(workspaceId, group), id), { archived, updatedAt: serverTimestamp() })
}

const PERSON_BILLING = 'clientPersonBilling'

/**
 * Writes a client and its billing details in one batch, so a private person's details never exist without their
 * client and are removed when the client becomes a company or loses its billing details.
 */
async function saveClientWithBilling(
  workspaceId: string,
  id: string,
  name: string,
  details: CatalogInput['billing'],
  exists: boolean,
): Promise<void> {
  const clientRef = doc(path(workspaceId, 'clients'), id)
  const personRef = doc(path(workspaceId, PERSON_BILLING), id)
  const batch = writeBatch(db)
  if (exists) {
    batch.update(clientRef, { name, billing: details ? details.billing : deleteField(), updatedAt: serverTimestamp() })
  } else {
    batch.set(clientRef, {
      name,
      ...(details ? { billing: details.billing } : {}),
      archived: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  }
  if (details?.person) batch.set(personRef, { ...details.person, updatedAt: serverTimestamp() })
  else if (exists) batch.delete(personRef)
  await batch.commit()
}

/** Private persons' billing details by client ID. Only owners and managers may read them. */
export function subscribeToPersonBilling(
  workspaceId: string,
  onChange: (details: Map<string, PersonBillingDetails>) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    path(workspaceId, PERSON_BILLING),
    (snapshot) => onChange(new Map(snapshot.docs.map((item) => [item.id, readPersonBillingDetails(item.data())]))),
    onError,
  )
}

/** A private person's billing details, or undefined when there are none. Only owners and managers may read them. */
export async function loadPersonBilling(
  workspaceId: string,
  clientId: string,
): Promise<PersonBillingDetails | undefined> {
  const snapshot = await getDoc(doc(path(workspaceId, PERSON_BILLING), clientId))
  const data = snapshot.data()
  return data ? readPersonBillingDetails(data) : undefined
}
