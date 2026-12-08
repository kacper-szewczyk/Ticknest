import { FieldValue, type DocumentData, type DocumentReference, type Firestore } from 'firebase-admin/firestore'
import {
  type RateLevel,
  WORKSPACE_RATE_ID,
  amountMinor,
  candidateRateIds,
  readCurrency,
  readRateMinor,
  resolveCurrency,
  resolveRate,
} from '../../../shared/billableRates'

/**
 * Where a snapshot's rate came from: a rate level, a one-off rate set by the recalculation tool (`manual`), or either
 * of those after a percentage discount (`discountPercent` is set).
 */
export type EntryRateSource = RateLevel | 'manual'

/** `workspaces/{workspaceId}/entryRates/{entryId}`: the rate and amount of one completed billable entry. */
export type EntryRate = {
  userId: string
  clientId: string | null
  projectId: string | null
  startAt: FirebaseFirestore.Timestamp
  durationSeconds: number
  hourlyRateMinor: number
  currency: string
  amountMinor: number
  source: EntryRateSource
  discountPercent: number | null
}

/** The fields of a time entry that decide its rate and amount. */
export type RatedEntry = {
  userId: string
  clientId: string | null
  projectId: string | null
  startAt: FirebaseFirestore.Timestamp
  durationSeconds: number
}

function optionalId(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** A completed billable entry's rate inputs, or null when the entry has no amount (running, non-billable, invalid). */
export function ratedEntry(data: DocumentData | undefined): RatedEntry | null {
  if (!data || data.billable !== true || typeof data.userId !== 'string') return null
  const startAt = data.startAt as FirebaseFirestore.Timestamp | null | undefined
  const endAt = data.endAt as FirebaseFirestore.Timestamp | null | undefined
  if (!startAt || !endAt || typeof startAt.toMillis !== 'function' || typeof endAt.toMillis !== 'function') return null
  const durationSeconds = Math.floor((endAt.toMillis() - startAt.toMillis()) / 1000)
  if (durationSeconds <= 0) return null
  return {
    userId: data.userId,
    clientId: optionalId(data.clientId),
    projectId: optionalId(data.projectId),
    startAt,
    durationSeconds,
  }
}

/** The current rates and currencies of one workspace, read once and reused for many entries. */
export class WorkspaceRates {
  private readonly rates = new Map<string, number | null>()
  private readonly clientCurrencies = new Map<string, string | null>()
  private workspaceCurrency: string | null = null
  private loaded = false

  constructor(
    private readonly db: Firestore,
    private readonly workspaceRef: DocumentReference,
  ) {}

  /** Loads every rate document. Without the workspace settings document (no default currency), nothing is billed. */
  async load(): Promise<boolean> {
    const snapshot = await this.workspaceRef.collection('rates').get()
    for (const rate of snapshot.docs) {
      this.rates.set(rate.id, readRateMinor(rate.get('hourlyRateMinor')))
      if (rate.id === WORKSPACE_RATE_ID) this.workspaceCurrency = readCurrency(rate.get('currency'))
    }
    this.loaded = true
    return this.workspaceCurrency !== null
  }

  /** Loads only the rate documents that can apply to `entry`: cheaper than `load` for a single entry. */
  async loadFor(entry: RatedEntry): Promise<boolean> {
    const ids = candidateRateIds(entry).map((candidate) => candidate.id)
    const refs = ids.map((id) => this.workspaceRef.collection('rates').doc(id))
    const snapshots = await this.db.getAll(...refs)
    for (const rate of snapshots) {
      this.rates.set(rate.id, rate.exists ? readRateMinor(rate.get('hourlyRateMinor')) : null)
      if (rate.id === WORKSPACE_RATE_ID)
        this.workspaceCurrency = rate.exists ? readCurrency(rate.get('currency')) : null
    }
    return this.workspaceCurrency !== null
  }

  private async clientCurrency(clientId: string | null): Promise<string | null> {
    if (!clientId) return null
    if (!this.clientCurrencies.has(clientId)) {
      const client = await this.workspaceRef.collection('clients').doc(clientId).get()
      this.clientCurrencies.set(clientId, readCurrency(client.get('billing.currency')))
    }
    return this.clientCurrencies.get(clientId) ?? null
  }

  /** The entry's currency: its client's billing currency, otherwise the workspace default. */
  async currencyFor(entry: RatedEntry): Promise<string | null> {
    return resolveCurrency(await this.clientCurrency(entry.clientId), this.workspaceCurrency)
  }

  /** The current rate snapshot for `entry`, or null when no rate or currency applies. */
  async snapshotFor(entry: RatedEntry): Promise<EntryRate | null> {
    if (!this.loaded && !(await this.loadFor(entry))) return null
    const rate = resolveRate(entry, this.rates)
    const currency = await this.currencyFor(entry)
    if (!rate || !currency) return null
    return {
      ...entry,
      hourlyRateMinor: rate.hourlyRateMinor,
      currency,
      amountMinor: amountMinor(entry.durationSeconds, rate.hourlyRateMinor),
      source: rate.level,
      discountPercent: null,
    }
  }
}

/** Whether a stored snapshot still belongs to the same member, client and project as the entry. */
export function sameRateContext(snapshot: DocumentData, entry: RatedEntry): boolean {
  return (
    snapshot.userId === entry.userId &&
    (snapshot.clientId ?? null) === entry.clientId &&
    (snapshot.projectId ?? null) === entry.projectId
  )
}

/**
 * Keeps an entry's rate snapshot in step with the entry. A new or re-assigned entry gets the current rate; when only
 * its times change, the stored rate (with any manual rate or discount) is kept and the amount recomputed, so later
 * rate changes never alter past amounts.
 */
export async function syncEntryRate(
  db: Firestore,
  workspaceId: string,
  entryId: string,
  entryData: DocumentData | undefined,
): Promise<'deleted' | 'kept' | 'created' | 'skipped'> {
  const workspaceRef = db.collection('workspaces').doc(workspaceId)
  const rateRef = workspaceRef.collection('entryRates').doc(entryId)
  const entry = ratedEntry(entryData)
  const existing = await rateRef.get()
  if (!entry) {
    if (!existing.exists) return 'skipped'
    await rateRef.delete()
    return 'deleted'
  }
  const stored = existing.data()
  if (stored && sameRateContext(stored, entry)) {
    const rate = readRateMinor(stored.hourlyRateMinor)
    if (rate !== null && readCurrency(stored.currency)) {
      const amount = amountMinor(entry.durationSeconds, rate)
      if (amount === stored.amountMinor && entry.durationSeconds === stored.durationSeconds) return 'kept'
      await rateRef.update({
        startAt: entry.startAt,
        durationSeconds: entry.durationSeconds,
        amountMinor: amount,
        updatedAt: FieldValue.serverTimestamp(),
      })
      return 'kept'
    }
  }
  const snapshot = await new WorkspaceRates(db, workspaceRef).snapshotFor(entry)
  if (!snapshot) {
    if (existing.exists) await rateRef.delete()
    return 'skipped'
  }
  await rateRef.set({ ...snapshot, updatedAt: FieldValue.serverTimestamp() })
  return 'created'
}
