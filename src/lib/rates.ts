import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/firestore'
import {
  type RateLevel,
  type RateTarget,
  WORKSPACE_RATE_ID,
  rateDocumentId,
  readCurrency,
  readRateMinor,
} from '../../shared/billableRates'
import { callFunction, db } from './firebase'
import { reportRange, type ReportFilters } from './reportFormat'
import type { EntryAmount } from './amounts'
import { loadInvoicedEntries } from './invoicing'

export type { RateLevel, RateTarget } from '../../shared/billableRates'
export type { EntryAmount } from './amounts'

/** One stored rate, keyed by its document ID (see `rateDocumentId`). */
export type Rate = {
  id: string
  level: RateLevel
  hourlyRateMinor: number | null
  clientId?: string
  projectId?: string
  userId?: string
}

/** Every rate of a workspace, and its default currency (null until an owner or manager sets one). */
export type WorkspaceRates = { currency: string | null; rates: Map<string, Rate> }

const ratesPath = (workspaceId: string) => collection(db, 'workspaces', workspaceId, 'rates')

function readRate(id: string, data: Record<string, unknown>): Rate | null {
  const level = data.level
  if (
    level !== 'workspace' &&
    level !== 'client' &&
    level !== 'project' &&
    level !== 'member' &&
    level !== 'memberProject'
  )
    return null
  const rate: Rate = { id, level, hourlyRateMinor: readRateMinor(data.hourlyRateMinor) }
  if (typeof data.clientId === 'string') rate.clientId = data.clientId
  if (typeof data.projectId === 'string') rate.projectId = data.projectId
  if (typeof data.userId === 'string') rate.userId = data.userId
  return rate
}

/** Owners and managers only: the rules deny rates to members. */
export function subscribeToRates(
  workspaceId: string,
  onChange: (rates: WorkspaceRates) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    ratesPath(workspaceId),
    (snapshot) => {
      const rates = new Map<string, Rate>()
      let currency: string | null = null
      for (const item of snapshot.docs) {
        const rate = readRate(item.id, item.data())
        if (rate) rates.set(item.id, rate)
        if (item.id === WORKSPACE_RATE_ID) currency = readCurrency(item.data().currency)
      }
      onChange({ currency, rates })
    },
    onError,
  )
}

/** Saves the workspace default currency and, optionally, the workspace default rate. */
export async function saveWorkspaceRate(
  workspaceId: string,
  uid: string,
  currency: string,
  hourlyRateMinor: number | null,
): Promise<void> {
  await setDoc(doc(ratesPath(workspaceId), WORKSPACE_RATE_ID), {
    level: 'workspace',
    currency,
    hourlyRateMinor,
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  })
}

/** Sets a client, project, member or member-on-project rate. */
export async function saveRate(
  workspaceId: string,
  uid: string,
  target: Exclude<RateTarget, { level: 'workspace' }>,
  hourlyRateMinor: number,
): Promise<void> {
  await setDoc(doc(ratesPath(workspaceId), rateDocumentId(target)), {
    ...target,
    hourlyRateMinor,
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  })
}

/** Removes a rate, so the next level down applies to new entries. */
export async function clearRate(workspaceId: string, target: RateTarget): Promise<void> {
  await deleteDoc(doc(ratesPath(workspaceId), rateDocumentId(target)))
}

/** Owners and managers only: the amounts of the report's entries, keyed by entry ID. */
export async function loadEntryAmounts(
  workspaceId: string,
  filters: Pick<ReportFilters, 'startDay' | 'endDay' | 'userId'>,
): Promise<Map<string, EntryAmount>> {
  const [start, end] = reportRange(filters)
  const parts: QueryConstraint[] = [
    where('startAt', '>=', Timestamp.fromDate(start)),
    where('startAt', '<', Timestamp.fromDate(end)),
    orderBy('startAt', 'desc'),
  ]
  if (filters.userId) parts.unshift(where('userId', '==', filters.userId))
  const [snapshot, invoiced] = await Promise.all([
    getDocs(query(collection(db, 'workspaces', workspaceId, 'entryRates'), ...parts)),
    loadInvoicedEntries(workspaceId, filters),
  ])
  const amounts = new Map<string, EntryAmount>()
  for (const item of snapshot.docs) {
    const data = item.data()
    const currency = readCurrency(data.currency)
    const hourlyRateMinor = readRateMinor(data.hourlyRateMinor)
    if (currency && hourlyRateMinor !== null && typeof data.amountMinor === 'number') {
      const amount: EntryAmount = { amountMinor: data.amountMinor, currency, hourlyRateMinor }
      const invoice = invoiced.get(item.id)
      if (invoice) amount.invoice = invoice
      amounts.set(item.id, amount)
    }
  }
  return amounts
}

export type RecalculationRequest = {
  workspaceId: string
  startDay: string
  endDay: string
  timezone: string
  userId: string | null
  clientId: string | null
  projectId: string | null
  apply: boolean
} & ({ mode: 'reapply' } | { mode: 'rate'; hourlyRateMinor: number } | { mode: 'discount'; percent: number })

export type RecalculationResult = {
  entryCount: number
  changedCount: number
  skippedCount: number
  before: { currency: string; amountMinor: number }[]
  after: { currency: string; amountMinor: number }[]
}

/** Previews (apply: false) or applies a change to past amounts through the recalculateEntryRates callable. */
export async function recalculateEntryRates(request: RecalculationRequest): Promise<RecalculationResult> {
  return callFunction<RecalculationRequest, RecalculationResult>('recalculateEntryRates', request)
}
