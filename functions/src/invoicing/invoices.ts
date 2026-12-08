// Invoices in Fakturownia from billable hours. See docs/firestore-data-model.md for the documents:
//
// - integrationSecrets/fakturownia: the subdomain and API token. No web client can read it.
// - integrations/fakturownia: what the owner sees: the subdomain and the token's last four characters.
// - invoices/{invoiceId}: one Fakturownia invoice, proforma or correction, with its lines.
// - invoicedEntries/{entryId}: which invoice line an entry is billed on, so it is never invoiced twice, and whether it
//   changed after invoicing.
//
// Creating an invoice or a correction takes a short lock on the integration, records the entries as pending, calls
// Fakturownia, and then confirms or removes them, so two requests cannot bill the same entries.

import { randomUUID } from 'node:crypto'
import {
  FieldValue,
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type Firestore,
} from 'firebase-admin/firestore'
import { WORKSPACE_RATE_ID, readCurrency, readRateMinor, resolveCurrency } from '../../../shared/billableRates'
import {
  type ClientBilling,
  type MissingInvoiceField,
  type PersonBillingDetails,
  missingInvoiceFields,
  readClientBilling,
  readPersonBillingDetails,
} from '../../../shared/clientBilling'
import {
  type InvoiceKind,
  type InvoiceLine,
  type InvoiceTaxRate,
  type InvoiceableEntry,
  type InvoicedEntryState,
  type LineGrouping,
  type LineNames,
  MAX_INVOICE_ENTRIES,
  buildInvoiceLines,
  fakturowniaBuyer,
  hoursHundredths,
  invoiceTotalMinor,
  invoicedEntryStatus,
  lineKey,
  lineGrossMinor,
  lineTotalMinor,
  minorText,
  quantityText,
} from '../../../shared/invoicing'
import { ratedEntry } from '../rates/entryRates'
import { type FakturowniaAccount, createInvoice, getInvoice, verifyAccount } from './fakturownia'

export const INTEGRATION_ID = 'fakturownia'

/** Expected failures, mapped to callable errors in index.ts. */
export type InvoicingErrorCode =
  | 'notConnected'
  | 'busy'
  | 'clientNotFound'
  | 'missingBilling'
  | 'noCurrency'
  | 'noEntries'
  | 'tooManyEntries'
  | 'previewChanged'
  | 'invoiceNotFound'
  | 'notCorrectable'
  | 'noChanges'

export class InvoicingError extends Error {
  constructor(
    readonly code: InvoicingErrorCode,
    readonly missing: MissingInvoiceField[] = [],
  ) {
    super(code)
  }
}

// Longer than the callables' 120 s timeout, so a lock never expires while its request still runs.
const LOCK_MS = 3 * 60 * 1000
// A pending entry older than this belongs to a request that crashed between Fakturownia and Firestore.
const STALE_PENDING_MS = 10 * 60 * 1000
const READ_CHUNK = 300
const WRITE_CHUNK = 400

const secretRef = (workspaceRef: DocumentReference) => workspaceRef.collection('integrationSecrets').doc(INTEGRATION_ID)
const integrationRef = (workspaceRef: DocumentReference) => workspaceRef.collection('integrations').doc(INTEGRATION_ID)

// ---------------------------------------------------------------------------------------------------------------------
// Connecting

/** Verifies the subdomain and token with Fakturownia, then stores them. Throws FakturowniaError when they are wrong. */
export async function connectFakturownia(
  db: Firestore,
  workspaceRef: DocumentReference,
  account: FakturowniaAccount,
  uid: string,
): Promise<{ subdomain: string; tokenLast4: string }> {
  await verifyAccount(account)
  const tokenLast4 = account.apiToken.slice(-4)
  const batch = db.batch()
  batch.set(secretRef(workspaceRef), { ...account, updatedAt: FieldValue.serverTimestamp() })
  batch.set(
    integrationRef(workspaceRef),
    {
      provider: INTEGRATION_ID,
      subdomain: account.subdomain,
      tokenLast4,
      connectedBy: uid,
      connectedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  )
  await batch.commit()
  return { subdomain: account.subdomain, tokenLast4 }
}

/** Removes the token. Invoices and invoiced entries stay, so nothing is billed twice after reconnecting. */
export async function disconnectFakturownia(db: Firestore, workspaceRef: DocumentReference): Promise<void> {
  const batch = db.batch()
  batch.delete(secretRef(workspaceRef))
  batch.delete(integrationRef(workspaceRef))
  await batch.commit()
}

async function withInvoicingLock<T>(
  db: Firestore,
  workspaceRef: DocumentReference,
  work: (account: FakturowniaAccount) => Promise<T>,
): Promise<T> {
  const ref = secretRef(workspaceRef)
  const lockId = randomUUID()
  const account = await db.runTransaction(async (transaction) => {
    const secret = await transaction.get(ref)
    const subdomain = secret.get('subdomain')
    const apiToken = secret.get('apiToken')
    if (!secret.exists || typeof subdomain !== 'string' || typeof apiToken !== 'string') {
      throw new InvoicingError('notConnected')
    }
    const lockedUntil = secret.get('lockedUntil') as Timestamp | undefined
    if (lockedUntil && lockedUntil.toMillis() > Date.now()) throw new InvoicingError('busy')
    transaction.update(ref, { lockId, lockedUntil: Timestamp.fromMillis(Date.now() + LOCK_MS) })
    return { subdomain, apiToken }
  })
  try {
    return await work(account)
  } finally {
    await db.runTransaction(async (transaction) => {
      const secret = await transaction.get(ref)
      if (secret.exists && secret.get('lockId') === lockId) {
        transaction.update(ref, { lockId: FieldValue.delete(), lockedUntil: FieldValue.delete() })
      }
    })
  }
}

async function readAccount(workspaceRef: DocumentReference): Promise<FakturowniaAccount> {
  const secret = await secretRef(workspaceRef).get()
  const subdomain = secret.get('subdomain')
  const apiToken = secret.get('apiToken')
  if (!secret.exists || typeof subdomain !== 'string' || typeof apiToken !== 'string') {
    throw new InvoicingError('notConnected')
  }
  return { subdomain, apiToken }
}

// ---------------------------------------------------------------------------------------------------------------------
// Preview and create

export type InvoiceRequest = {
  clientId: string
  startMs: number
  endMs: number
  /** The first and last day of the period, in the owner's time zone; the last one is the sell date. */
  startDay: string
  endDay: string
  /** Today in the owner's time zone: the issue date. */
  issueDay: string
  timezone: string
  grouping: LineGrouping
  kind: InvoiceKind
  taxRate: InvoiceTaxRate
  names: LineNames
}

type CandidateEntry = InvoiceableEntry & { startAt: Timestamp; currency: string }

type InvoiceClient = {
  name: string
  billing: ClientBilling | undefined
  person: PersonBillingDetails | undefined
}

export type InvoicePreview = {
  currency: string | null
  missing: MissingInvoiceField[]
  lines: Omit<InvoiceLine, 'entryIds'>[]
  totalNetMinor: number
  entryIds: string[]
  /** Completed billable entries of the client left out: no amount, billed in another currency, or already invoiced. */
  skipped: { noAmount: number; otherCurrency: number; invoiced: number }
}

async function readClient(workspaceRef: DocumentReference, clientId: string): Promise<InvoiceClient> {
  const client = await workspaceRef.collection('clients').doc(clientId).get()
  if (!client.exists) throw new InvoicingError('clientNotFound')
  const billing = readClientBilling(client.get('billing'))
  let person: PersonBillingDetails | undefined
  if (billing?.buyerType === 'person') {
    const details = await workspaceRef.collection('clientPersonBilling').doc(clientId).get()
    person = readPersonBillingDetails(details.data() ?? {})
  }
  const name = client.get('name')
  return { name: typeof name === 'string' ? name : '', billing, person }
}

function isActiveInvoicedEntry(data: DocumentData | undefined): boolean {
  if (!data) return false
  if (data.status !== 'pending') return true
  const updatedAt = data.updatedAt as Timestamp | undefined
  return !updatedAt || Date.now() - updatedAt.toMillis() < STALE_PENDING_MS
}

async function loadCandidates(
  db: Firestore,
  workspaceRef: DocumentReference,
  request: Pick<InvoiceRequest, 'clientId' | 'startMs' | 'endMs'>,
  client: InvoiceClient,
): Promise<{ currency: string | null; entries: CandidateEntry[]; skipped: InvoicePreview['skipped'] }> {
  const workspaceRate = await workspaceRef.collection('rates').doc(WORKSPACE_RATE_ID).get()
  const currency = resolveCurrency(client.billing?.currency, workspaceRate.get('currency'))
  const snapshot = await workspaceRef
    .collection('timeEntries')
    .where('clientId', '==', request.clientId)
    .where('startAt', '>=', Timestamp.fromMillis(request.startMs))
    .where('startAt', '<', Timestamp.fromMillis(request.endMs))
    .orderBy('startAt')
    .limit(MAX_INVOICE_ENTRIES + 1)
    .get()
  if (snapshot.size > MAX_INVOICE_ENTRIES) throw new InvoicingError('tooManyEntries')

  const rated = snapshot.docs.flatMap((document) => {
    const data = document.data()
    const entry = ratedEntry(data)
    return entry ? [{ id: document.id, data, entry }] : []
  })
  const skipped = { noAmount: 0, otherCurrency: 0, invoiced: 0 }
  const entries: CandidateEntry[] = []
  for (let index = 0; index < rated.length; index += READ_CHUNK) {
    const chunk = rated.slice(index, index + READ_CHUNK)
    const [rates, invoiced] = await Promise.all([
      db.getAll(...chunk.map(({ id }) => workspaceRef.collection('entryRates').doc(id))),
      db.getAll(...chunk.map(({ id }) => workspaceRef.collection('invoicedEntries').doc(id))),
    ])
    for (const [position, { id, data, entry }] of chunk.entries()) {
      if (isActiveInvoicedEntry(invoiced[position].data())) {
        skipped.invoiced += 1
        continue
      }
      const rate = rates[position].data()
      const hourlyRateMinor = readRateMinor(rate?.hourlyRateMinor)
      const entryCurrency = readCurrency(rate?.currency)
      if (hourlyRateMinor === null || !entryCurrency || hourlyRateMinor === 0) {
        skipped.noAmount += 1
        continue
      }
      if (entryCurrency !== currency) {
        skipped.otherCurrency += 1
        continue
      }
      entries.push({
        id,
        startAt: entry.startAt,
        currency: entryCurrency,
        projectId: entry.projectId,
        projectName: typeof data.projectName === 'string' ? data.projectName : '',
        taskId: typeof data.taskId === 'string' && data.taskId ? data.taskId : null,
        taskName: typeof data.taskName === 'string' ? data.taskName : '',
        durationSeconds: entry.durationSeconds,
        hourlyRateMinor,
      })
    }
  }
  return { currency, entries, skipped }
}

function withoutEntryIds(lines: InvoiceLine[]): Omit<InvoiceLine, 'entryIds'>[] {
  return lines.map(({ entryIds: _entryIds, ...line }) => line)
}

async function buildPreview(
  db: Firestore,
  workspaceRef: DocumentReference,
  request: InvoiceRequest,
): Promise<{ preview: InvoicePreview; client: InvoiceClient; lines: InvoiceLine[]; entries: CandidateEntry[] }> {
  const client = await readClient(workspaceRef, request.clientId)
  const { currency, entries, skipped } = await loadCandidates(db, workspaceRef, request, client)
  const lines = buildInvoiceLines(entries, request.grouping, request.names)
  const entryIds = lines.flatMap((line) => line.entryIds).sort()
  return {
    preview: {
      currency,
      missing: missingInvoiceFields(client.billing, client.person),
      lines: withoutEntryIds(lines),
      totalNetMinor: invoiceTotalMinor(lines),
      entryIds,
      skipped,
    },
    client,
    lines,
    entries,
  }
}

/** What an invoice for a client and period would contain. Nothing is written. */
export async function previewInvoice(
  db: Firestore,
  workspaceRef: DocumentReference,
  request: InvoiceRequest,
): Promise<InvoicePreview> {
  return (await buildPreview(db, workspaceRef, request)).preview
}

type PositionLine = Pick<InvoiceLine, 'name' | 'quantityHundredths' | 'priceNetMinor' | 'totalNetMinor'>

/**
 * A Fakturownia position. Fakturownia requires the gross total and derives the rest from it, so the totals are sent
 * as the preview computes them: the net total, and the gross total that rounds back to it.
 */
function positionFor(
  line: PositionLine,
  tax: InvoiceTaxRate,
  totalGrossMinor = lineGrossMinor(line.totalNetMinor, tax),
) {
  return {
    name: line.name,
    quantity: quantityText(line.quantityHundredths),
    quantity_unit: 'h',
    price_net: minorText(line.priceNetMinor),
    total_price_net: minorText(line.totalNetMinor),
    total_price_gross: minorText(totalGrossMinor),
    tax,
  }
}

async function writeInChunks<T>(
  db: Firestore,
  items: readonly T[],
  write: (batch: FirebaseFirestore.WriteBatch, item: T) => void,
): Promise<void> {
  for (let index = 0; index < items.length; index += WRITE_CHUNK) {
    const batch = db.batch()
    for (const item of items.slice(index, index + WRITE_CHUNK)) write(batch, item)
    await batch.commit()
  }
}

export type CreatedInvoice = { invoiceId: string; number: string; externalId: number }

/**
 * Creates the invoice in Fakturownia and records it. `expectedEntryIds` are the entries the owner saw in the preview;
 * if the entries changed since, nothing is created, so the invoice always matches what was previewed.
 */
export async function createFakturowniaInvoice(
  db: Firestore,
  workspaceRef: DocumentReference,
  request: InvoiceRequest,
  expectedEntryIds: readonly string[],
  uid: string,
): Promise<CreatedInvoice> {
  return withInvoicingLock(db, workspaceRef, async (account) => {
    const { preview, client, lines, entries } = await buildPreview(db, workspaceRef, request)
    if (preview.missing.length > 0 || !client.billing) throw new InvoicingError('missingBilling', preview.missing)
    if (!preview.currency) throw new InvoicingError('noCurrency')
    if (lines.length === 0) throw new InvoicingError('noEntries')
    const expected = [...expectedEntryIds].sort()
    if (expected.length !== preview.entryIds.length || expected.some((id, i) => id !== preview.entryIds[i])) {
      throw new InvoicingError('previewChanged')
    }

    const invoiceRef = workspaceRef.collection('invoices').doc()
    const entryLine = new Map(lines.flatMap((line) => line.entryIds.map((id) => [id, line.key] as const)))
    const pendingEntries = entries.filter((entry) => entryLine.has(entry.id))
    await invoiceRef.set({
      provider: INTEGRATION_ID,
      status: 'creating',
      kind: request.kind,
      clientId: request.clientId,
      clientName: client.name,
      startDay: request.startDay,
      endDay: request.endDay,
      issueDay: request.issueDay,
      timezone: request.timezone,
      grouping: request.grouping,
      taxRate: request.taxRate,
      currency: preview.currency,
      lines: withoutEntryIds(lines),
      totalNetMinor: preview.totalNetMinor,
      entryCount: pendingEntries.length,
      changedCount: 0,
      createdBy: uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })
    await writeInChunks(db, pendingEntries, (batch, entry) => {
      batch.set(workspaceRef.collection('invoicedEntries').doc(entry.id), {
        invoiceId: invoiceRef.id,
        invoiceNumber: null,
        invoiceKind: request.kind,
        clientId: request.clientId,
        startAt: entry.startAt,
        grouping: request.grouping,
        lineKey: entryLine.get(entry.id),
        billedDurationSeconds: entry.durationSeconds,
        status: 'pending',
        current: { belongs: true, durationSeconds: entry.durationSeconds },
        ignored: null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    })

    let created
    try {
      created = await createInvoice(account, {
        kind: request.kind,
        number: null,
        issue_date: request.issueDay,
        sell_date: request.endDay,
        currency: preview.currency,
        ...fakturowniaBuyer(client.name, client.billing, client.person),
        positions: lines.map((line) => positionFor(line, request.taxRate)),
      })
    } catch (error) {
      await writeInChunks(db, pendingEntries, (batch, entry) =>
        batch.delete(workspaceRef.collection('invoicedEntries').doc(entry.id)),
      )
      await invoiceRef.delete()
      throw error
    }

    await invoiceRef.update({
      status: 'issued',
      externalId: created.id,
      number: created.number,
      token: created.token,
      govStatus: created.govStatus,
      govId: created.govId,
      updatedAt: FieldValue.serverTimestamp(),
    })
    await writeInChunks(db, pendingEntries, (batch, entry) =>
      batch.update(workspaceRef.collection('invoicedEntries').doc(entry.id), {
        status: 'ok',
        invoiceNumber: created.number,
        updatedAt: FieldValue.serverTimestamp(),
      }),
    )
    await integrationRef(workspaceRef).set({ lastTaxRate: request.taxRate }, { merge: true })
    return { invoiceId: invoiceRef.id, number: created.number, externalId: created.id }
  })
}

/** Reads the invoice back from Fakturownia: its number and, for KSeF, `gov_status` and `gov_id`. */
export async function refreshFakturowniaInvoice(
  workspaceRef: DocumentReference,
  invoiceId: string,
): Promise<{ number: string; govStatus: string | null; govId: string | null }> {
  const invoiceRef = workspaceRef.collection('invoices').doc(invoiceId)
  const invoice = await invoiceRef.get()
  const externalId = invoice.get('externalId')
  if (!invoice.exists || typeof externalId !== 'number') throw new InvoicingError('invoiceNotFound')
  const remote = await getInvoice(await readAccount(workspaceRef), externalId)
  await invoiceRef.update({
    number: remote.number,
    govStatus: remote.govStatus,
    govId: remote.govId,
    updatedAt: FieldValue.serverTimestamp(),
  })
  return { number: remote.number, govStatus: remote.govStatus, govId: remote.govId }
}

// ---------------------------------------------------------------------------------------------------------------------
// Changes after invoicing

/** Where an entry stands against its invoice line now: whether it still belongs to the line, and for how long. */
export function currentInvoicedState(
  invoiced: DocumentData,
  entryData: DocumentData | undefined,
  entryRate: DocumentData | undefined,
): InvoicedEntryState {
  const entry = ratedEntry(entryData)
  const hourlyRateMinor = readRateMinor(entryRate?.hourlyRateMinor)
  if (!entry || hourlyRateMinor === null || entry.clientId !== invoiced.clientId) {
    return { belongs: false, durationSeconds: entry?.durationSeconds ?? 0 }
  }
  const taskId = typeof entryData?.taskId === 'string' && entryData.taskId ? entryData.taskId : null
  const key = lineKey({ projectId: entry.projectId, taskId, hourlyRateMinor }, invoiced.grouping as LineGrouping)
  return { belongs: key === invoiced.lineKey, durationSeconds: entry.durationSeconds }
}

function sameState(a: unknown, b: InvoicedEntryState): boolean {
  if (!a || typeof a !== 'object') return false
  const state = a as Record<string, unknown>
  return state.belongs === b.belongs && state.durationSeconds === b.durationSeconds
}

async function updateChangedCount(workspaceRef: DocumentReference, invoiceId: string): Promise<void> {
  const changed = await workspaceRef
    .collection('invoicedEntries')
    .where('invoiceId', '==', invoiceId)
    .where('status', '==', 'changed')
    .count()
    .get()
  await workspaceRef
    .collection('invoices')
    .doc(invoiceId)
    .update({ changedCount: changed.data().count, updatedAt: FieldValue.serverTimestamp() })
}

/**
 * Compares an invoiced entry with what its invoice bills and flags it as changed when they differ. Runs after the
 * entry's rate snapshot is updated, from the time entry trigger and after a recalculation of amounts.
 */
export async function refreshInvoicedEntry(
  db: Firestore,
  workspaceRef: DocumentReference,
  entryId: string,
  entryData?: DocumentData | null,
): Promise<'none' | 'unchanged' | 'updated'> {
  const invoicedRef = workspaceRef.collection('invoicedEntries').doc(entryId)
  const invoiced = (await invoicedRef.get()).data()
  if (!invoiced || invoiced.status === 'pending') return 'none'
  const [entry, rate] = await Promise.all([
    entryData === undefined ? workspaceRef.collection('timeEntries').doc(entryId).get() : null,
    workspaceRef.collection('entryRates').doc(entryId).get(),
  ])
  const data = entryData === undefined ? entry?.data() : (entryData ?? undefined)
  const current = currentInvoicedState(invoiced, data, rate.data())
  const ignored =
    invoiced.ignored && typeof invoiced.ignored === 'object' ? (invoiced.ignored as InvoicedEntryState) : null
  const status = invoicedEntryStatus(invoiced.billedDurationSeconds as number, current, ignored)
  if (status === invoiced.status && sameState(invoiced.current, current)) return 'unchanged'
  await invoicedRef.update({
    status,
    current,
    ...(status === 'ok' ? { ignored: null } : {}),
    updatedAt: FieldValue.serverTimestamp(),
  })
  if (status !== invoiced.status) await updateChangedCount(workspaceRef, invoiced.invoiceId as string)
  return 'updated'
}

/** Keeps the invoice as it is: changed entries become `ignored` until they change again. */
export async function ignoreInvoiceChanges(
  db: Firestore,
  workspaceRef: DocumentReference,
  invoiceId: string,
): Promise<number> {
  const invoice = await workspaceRef.collection('invoices').doc(invoiceId).get()
  if (!invoice.exists) throw new InvoicingError('invoiceNotFound')
  const changed = await workspaceRef
    .collection('invoicedEntries')
    .where('invoiceId', '==', invoiceId)
    .where('status', '==', 'changed')
    .get()
  await writeInChunks(db, changed.docs, (batch, document) =>
    batch.update(document.ref, {
      status: 'ignored',
      ignored: document.get('current'),
      updatedAt: FieldValue.serverTimestamp(),
    }),
  )
  await updateChangedCount(workspaceRef, invoiceId)
  return changed.size
}

type StoredLine = Omit<InvoiceLine, 'entryIds'>

function readStoredLines(value: unknown): StoredLine[] {
  return Array.isArray(value) ? (value as StoredLine[]) : []
}

/**
 * Issues a correction invoice in Fakturownia for the changed entries of a VAT invoice. Each affected line is corrected
 * from what it bills now to what its entries add up to now, at the line's unit price. Entries that no longer belong to
 * their line (deleted, no longer billable, moved to another client, project, task or rate) leave the invoice and can
 * be invoiced again; the others are billed as they are now.
 */
export async function correctFakturowniaInvoice(
  db: Firestore,
  workspaceRef: DocumentReference,
  invoiceId: string,
  reason: string,
  issueDay: string,
  uid: string,
): Promise<CreatedInvoice | null> {
  return withInvoicingLock(db, workspaceRef, async (account) => {
    const invoiceRef = workspaceRef.collection('invoices').doc(invoiceId)
    const invoice = (await invoiceRef.get()).data()
    if (!invoice) throw new InvoicingError('invoiceNotFound')
    if (invoice.kind !== 'vat' || invoice.status !== 'issued' || typeof invoice.externalId !== 'number') {
      throw new InvoicingError('notCorrectable')
    }
    const changed = await workspaceRef
      .collection('invoicedEntries')
      .where('invoiceId', '==', invoiceId)
      .where('status', '==', 'changed')
      .get()
    if (changed.empty) throw new InvoicingError('noChanges')

    const lines = readStoredLines(invoice.lines)
    const deltas = new Map<string, number>()
    for (const document of changed.docs) {
      const current = document.get('current') as InvoicedEntryState
      const billed = document.get('billedDurationSeconds') as number
      const after = current.belongs ? current.durationSeconds : 0
      const key = document.get('lineKey') as string
      deltas.set(key, (deltas.get(key) ?? 0) + after - billed)
    }
    const corrected = lines.flatMap((line) => {
      const delta = deltas.get(line.key)
      if (delta === undefined) return []
      const durationSeconds = Math.max(0, line.durationSeconds + delta)
      const quantityHundredths = hoursHundredths(durationSeconds)
      return [
        {
          before: line,
          after: {
            ...line,
            durationSeconds,
            quantityHundredths,
            totalNetMinor: lineTotalMinor(quantityHundredths, line.priceNetMinor),
          },
        },
      ]
    })
    const tax = invoice.taxRate as InvoiceTaxRate
    const positions = corrected
      .filter(({ before, after }) => before.quantityHundredths !== after.quantityHundredths)
      .map(({ before, after }) => {
        // The difference position is after minus before, so its totals match the two attributes exactly.
        const difference = {
          ...after,
          quantityHundredths: after.quantityHundredths - before.quantityHundredths,
          totalNetMinor: after.totalNetMinor - before.totalNetMinor,
        }
        const grossDifference = lineGrossMinor(after.totalNetMinor, tax) - lineGrossMinor(before.totalNetMinor, tax)
        return {
          ...positionFor(difference, tax, grossDifference),
          kind: 'correction',
          correction_before_attributes: { ...positionFor(before, tax), kind: 'correction_before' },
          correction_after_attributes: { ...positionFor(after, tax), kind: 'correction_after' },
        }
      })

    const correctionRef = workspaceRef.collection('invoices').doc()
    let created: Awaited<ReturnType<typeof createInvoice>> | null = null
    // Changes that do not move a line's rounded quantity need no correction document, only new records.
    if (positions.length > 0) {
      // Fakturownia needs the buyer on a correction too. It repeats the corrected invoice's buyer as Fakturownia
      // stored it, which stays right even if the client's billing details changed since.
      const original = await getInvoice(account, invoice.externalId)
      created = await createInvoice(account, {
        ...original.buyer,
        ...(original.clientId === null ? {} : { client_id: original.clientId }),
        kind: 'correction',
        invoice_id: invoice.externalId,
        from_invoice_id: invoice.externalId,
        correction_reason: reason,
        issue_date: issueDay,
        currency: invoice.currency,
        positions,
      })
      const totalNetMinor = corrected.reduce(
        (total, { before, after }) => total + after.totalNetMinor - before.totalNetMinor,
        0,
      )
      await correctionRef.set({
        provider: INTEGRATION_ID,
        status: 'issued',
        kind: 'correction',
        correctsInvoiceId: invoiceId,
        correctsNumber: invoice.number ?? null,
        reason,
        clientId: invoice.clientId,
        clientName: invoice.clientName,
        startDay: invoice.startDay,
        endDay: invoice.endDay,
        issueDay,
        timezone: invoice.timezone,
        grouping: invoice.grouping,
        taxRate: tax,
        currency: invoice.currency,
        lines: corrected.map(({ before, after }) => ({ ...after, before })),
        totalNetMinor,
        entryCount: changed.size,
        changedCount: 0,
        externalId: created.id,
        number: created.number,
        token: created.token,
        govStatus: created.govStatus,
        govId: created.govId,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      })
    }

    await writeInChunks(db, changed.docs, (batch, document) => {
      const current = document.get('current') as InvoicedEntryState
      if (!current.belongs) batch.delete(document.ref)
      else {
        batch.update(document.ref, {
          status: 'ok',
          billedDurationSeconds: current.durationSeconds,
          ignored: null,
          ...(created ? { correctionInvoiceId: correctionRef.id, correctionNumber: created.number } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        })
      }
    })
    const removedCount = changed.docs.filter(
      (document) => !(document.get('current') as InvoicedEntryState).belongs,
    ).length
    const afterLines = lines.map((line) => corrected.find(({ before }) => before.key === line.key)?.after ?? line)
    await invoiceRef.update({
      lines: afterLines,
      totalNetMinor: invoiceTotalMinor(afterLines),
      entryCount: Math.max(0, (typeof invoice.entryCount === 'number' ? invoice.entryCount : 0) - removedCount),
      changedCount: 0,
      ...(created ? { correctionIds: FieldValue.arrayUnion(correctionRef.id) } : {}),
      updatedAt: FieldValue.serverTimestamp(),
    })
    return created ? { invoiceId: correctionRef.id, number: created.number, externalId: created.id } : null
  })
}
