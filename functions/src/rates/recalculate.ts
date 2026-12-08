import {
  FieldValue,
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type Firestore,
} from 'firebase-admin/firestore'
import { addToTotals, amountMinor, discountedRate, readCurrency, readRateMinor } from '../../../shared/billableRates'
import { type EntryRate, WorkspaceRates, ratedEntry } from './entryRates'

/** How the recalculation tool changes stored amounts. */
export type RecalculationMode =
  { kind: 'reapply' } | { kind: 'rate'; hourlyRateMinor: number } | { kind: 'discount'; percent: number }

export type RecalculationScope = {
  startMs: number
  endMs: number
  userId: string | null
  clientId: string | null
  projectId: string | null
}

export type CurrencyTotal = { currency: string; amountMinor: number }

export type RecalculationResult = {
  /** Completed billable entries in the scope. */
  entryCount: number
  /** Entries whose stored rate or amount changes. */
  changedCount: number
  /** Entries left without an amount: no rate or currency applies, or (for a discount) there is no amount yet. */
  skippedCount: number
  before: CurrencyTotal[]
  after: CurrencyTotal[]
}

/** The most entries one recalculation may touch; a larger range has to be split. */
export const MAX_RECALCULATION_ENTRIES = 5000
const READ_CHUNK = 300
const WRITE_CHUNK = 400

export class TooManyEntriesError extends Error {}

function totalsList(totals: Map<string, number>): CurrencyTotal[] {
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amountMinor: amount }))
}

/** A discount on top of an earlier one: 10% then 10% is 19% off the original rate. */
export function combineDiscounts(previous: number | null, percent: number): number {
  const remaining = ((100 - (previous ?? 0)) * (100 - percent)) / 100
  return Math.round((100 - remaining) * 100) / 100
}

function nextSnapshot(
  mode: RecalculationMode,
  stored: DocumentData | undefined,
  current: EntryRate | null,
  entry: NonNullable<ReturnType<typeof ratedEntry>>,
  currency: string | null,
): EntryRate | null {
  if (mode.kind === 'reapply') return current
  if (mode.kind === 'rate') {
    if (!currency) return null
    return {
      ...entry,
      hourlyRateMinor: mode.hourlyRateMinor,
      currency,
      amountMinor: amountMinor(entry.durationSeconds, mode.hourlyRateMinor),
      source: 'manual',
      discountPercent: null,
    }
  }
  const rate = readRateMinor(stored?.hourlyRateMinor)
  const storedCurrency = readCurrency(stored?.currency)
  if (!stored || rate === null || !storedCurrency) return null
  const hourlyRateMinor = discountedRate(rate, mode.percent)
  return {
    ...entry,
    hourlyRateMinor,
    currency: storedCurrency,
    amountMinor: amountMinor(entry.durationSeconds, hourlyRateMinor),
    source: stored.source as EntryRate['source'],
    discountPercent: combineDiscounts(
      typeof stored.discountPercent === 'number' ? stored.discountPercent : null,
      mode.percent,
    ),
  }
}

/**
 * Previews or applies a change to the stored amounts of completed billable entries in a date range: reapply the
 * current rates, set a one-off rate, or take a percentage off the stored rates. The rate settings are not changed.
 */
export async function recalculateEntryRates(
  db: Firestore,
  workspaceRef: DocumentReference,
  scope: RecalculationScope,
  mode: RecalculationMode,
  apply: boolean,
  onApplied?: (entryId: string) => Promise<unknown>,
): Promise<RecalculationResult> {
  let query = workspaceRef
    .collection('timeEntries')
    .where('startAt', '>=', Timestamp.fromMillis(scope.startMs))
    .where('startAt', '<', Timestamp.fromMillis(scope.endMs))
    .orderBy('startAt', 'desc')
  if (scope.userId) query = query.where('userId', '==', scope.userId)
  const entries = await query.limit(MAX_RECALCULATION_ENTRIES + 1).get()
  if (entries.size > MAX_RECALCULATION_ENTRIES) throw new TooManyEntriesError()

  const matching = entries.docs.flatMap((document) => {
    const entry = ratedEntry(document.data())
    if (!entry) return []
    if (scope.clientId && entry.clientId !== scope.clientId) return []
    if (scope.projectId && entry.projectId !== scope.projectId) return []
    return [{ id: document.id, entry }]
  })

  const rates = new WorkspaceRates(db, workspaceRef)
  await rates.load()
  const before = new Map<string, number>()
  const after = new Map<string, number>()
  const writes: { id: string; snapshot: EntryRate | null }[] = []
  let skippedCount = 0

  for (let index = 0; index < matching.length; index += READ_CHUNK) {
    const chunk = matching.slice(index, index + READ_CHUNK)
    const storedSnapshots = await db.getAll(...chunk.map(({ id }) => workspaceRef.collection('entryRates').doc(id)))
    for (const [position, { id, entry }] of chunk.entries()) {
      const stored = storedSnapshots[position].data()
      if (stored && readCurrency(stored.currency) && typeof stored.amountMinor === 'number') {
        addToTotals(before, stored.currency as string, stored.amountMinor)
      }
      const current = mode.kind === 'reapply' ? await rates.snapshotFor(entry) : null
      const currency =
        mode.kind === 'rate' ? (readCurrency(stored?.currency) ?? (await rates.currencyFor(entry))) : null
      const next = nextSnapshot(mode, stored, current, entry, currency)
      if (!next) {
        skippedCount += 1
        // A discount leaves entries without an amount alone; reapplying drops amounts that no longer have a rate.
        if (mode.kind === 'reapply' && stored) writes.push({ id, snapshot: null })
        continue
      }
      addToTotals(after, next.currency, next.amountMinor)
      const unchanged =
        stored &&
        stored.hourlyRateMinor === next.hourlyRateMinor &&
        stored.currency === next.currency &&
        stored.amountMinor === next.amountMinor &&
        stored.source === next.source &&
        (stored.discountPercent ?? null) === next.discountPercent
      if (!unchanged) writes.push({ id, snapshot: next })
    }
  }

  if (apply) {
    for (let index = 0; index < writes.length; index += WRITE_CHUNK) {
      const batch = db.batch()
      for (const { id, snapshot } of writes.slice(index, index + WRITE_CHUNK)) {
        const ref = workspaceRef.collection('entryRates').doc(id)
        if (snapshot) batch.set(ref, { ...snapshot, updatedAt: FieldValue.serverTimestamp() })
        else batch.delete(ref)
      }
      await batch.commit()
    }
    if (onApplied) for (const { id } of writes) await onApplied(id)
  }

  return {
    entryCount: matching.length,
    changedCount: writes.length,
    skippedCount,
    before: totalsList(before),
    after: totalsList(after),
  }
}
