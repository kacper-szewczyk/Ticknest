// Invoices in Fakturownia (the invoicing feature). The web app reads the connection, invoices and invoiced entries;
// only the invoicing callables write them. See functions/src/invoicing/invoices.ts.
import {
  Timestamp,
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  where,
  type Unsubscribe,
} from 'firebase/firestore'
import type { MissingInvoiceField } from '../../shared/clientBilling'
import type { InvoiceKind, InvoiceLine, InvoiceTaxRate, LineGrouping } from '../../shared/invoicing'
import { i18n } from '../i18n'
import { readableError } from './errors'
import { callFunction, db } from './firebase'
import type { EntryInvoice } from './amounts'
import { reportRange, type ReportFilters } from './reportFormat'

export type { InvoiceKind, InvoiceTaxRate, LineGrouping } from '../../shared/invoicing'

/** The owner's view of the connection: never the token itself. */
export type FakturowniaConnection = { subdomain: string; tokenLast4: string; lastTaxRate: InvoiceTaxRate | null }

export type StoredInvoiceLine = Omit<InvoiceLine, 'entryIds'> & { before?: Omit<InvoiceLine, 'entryIds'> }

export type InvoiceRecord = {
  id: string
  status: 'creating' | 'issued'
  kind: InvoiceKind | 'correction'
  number: string | null
  externalId: number | null
  token: string | null
  govStatus: string | null
  govId: string | null
  clientId: string
  clientName: string
  startDay: string
  endDay: string
  issueDay: string
  taxRate: InvoiceTaxRate
  currency: string
  lines: StoredInvoiceLine[]
  totalNetMinor: number
  entryCount: number
  changedCount: number
  correctsNumber: string | null
  reason: string | null
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const optionalText = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

function readLine(value: unknown): StoredInvoiceLine | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Record<string, unknown>
  const line: StoredInvoiceLine = {
    key: text(data.key),
    name: text(data.name),
    durationSeconds: count(data.durationSeconds),
    quantityHundredths: count(data.quantityHundredths),
    priceNetMinor: count(data.priceNetMinor),
    totalNetMinor: count(data.totalNetMinor),
  }
  const before = readLine(data.before)
  if (before) line.before = before
  return line
}

export function readInvoice(id: string, data: Record<string, unknown>): InvoiceRecord {
  const kind = data.kind === 'proforma' || data.kind === 'correction' ? data.kind : 'vat'
  return {
    id,
    status: data.status === 'issued' ? 'issued' : 'creating',
    kind,
    number: optionalText(data.number),
    externalId: typeof data.externalId === 'number' ? data.externalId : null,
    token: optionalText(data.token),
    govStatus: optionalText(data.govStatus),
    govId: optionalText(data.govId),
    clientId: text(data.clientId),
    clientName: text(data.clientName),
    startDay: text(data.startDay),
    endDay: text(data.endDay),
    issueDay: text(data.issueDay),
    taxRate: (text(data.taxRate) || '23') as InvoiceTaxRate,
    currency: text(data.currency),
    lines: Array.isArray(data.lines) ? data.lines.flatMap((line) => readLine(line) ?? []) : [],
    totalNetMinor: count(data.totalNetMinor),
    entryCount: count(data.entryCount),
    changedCount: count(data.changedCount),
    correctsNumber: optionalText(data.correctsNumber),
    reason: optionalText(data.reason),
  }
}

/** Owners only. `null` while no account is connected. */
export function subscribeToFakturowniaConnection(
  workspaceId: string,
  onChange: (connection: FakturowniaConnection | null) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'workspaces', workspaceId, 'integrations', 'fakturownia'),
    (snapshot) => {
      const data = snapshot.data()
      if (!data || typeof data.subdomain !== 'string') return onChange(null)
      const lastTaxRate = typeof data.lastTaxRate === 'string' ? (data.lastTaxRate as InvoiceTaxRate) : null
      onChange({ subdomain: data.subdomain, tokenLast4: text(data.tokenLast4), lastTaxRate })
    },
    onError,
  )
}

/** Owners only: the newest invoices first. */
export function subscribeToInvoices(
  workspaceId: string,
  onChange: (invoices: InvoiceRecord[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'workspaces', workspaceId, 'invoices'), orderBy('createdAt', 'desc'), limit(100)),
    (snapshot) => onChange(snapshot.docs.map((item) => readInvoice(item.id, item.data()))),
    onError,
  )
}

export type { EntryInvoice } from './amounts'

/** Owners and managers: which of the report's entries are invoiced, keyed by entry ID. */
export async function loadInvoicedEntries(
  workspaceId: string,
  filters: Pick<ReportFilters, 'startDay' | 'endDay'>,
): Promise<Map<string, EntryInvoice>> {
  const [start, end] = reportRange(filters)
  const snapshot = await getDocs(
    query(
      collection(db, 'workspaces', workspaceId, 'invoicedEntries'),
      where('startAt', '>=', Timestamp.fromDate(start)),
      where('startAt', '<', Timestamp.fromDate(end)),
    ),
  )
  const invoiced = new Map<string, EntryInvoice>()
  for (const item of snapshot.docs) {
    const data = item.data()
    const status = data.status
    if (status === 'ok' || status === 'changed' || status === 'ignored' || status === 'pending') {
      invoiced.set(item.id, { number: optionalText(data.correctionNumber) ?? optionalText(data.invoiceNumber), status })
    }
  }
  return invoiced
}

/** The public link to an invoice in Fakturownia, from its share token. */
export function invoiceUrl(subdomain: string, token: string): string {
  return `https://${subdomain}.fakturownia.pl/invoice/${encodeURIComponent(token)}`
}

// ---------------------------------------------------------------------------------------------------------------------
// Callables

export async function connectFakturownia(workspaceId: string, subdomain: string, apiToken: string): Promise<void> {
  await callFunction('connectFakturownia', { workspaceId, subdomain, apiToken })
}

export async function disconnectFakturownia(workspaceId: string): Promise<void> {
  await callFunction('disconnectFakturownia', { workspaceId })
}

export type InvoiceDraft = {
  workspaceId: string
  clientId: string
  startDay: string
  endDay: string
  timezone: string
  grouping: LineGrouping
  kind: InvoiceKind
  taxRate: InvoiceTaxRate
  singleLineName: string
  noProjectName: string
}

export type InvoicePreview = {
  currency: string | null
  missing: MissingInvoiceField[]
  lines: Omit<InvoiceLine, 'entryIds'>[]
  totalNetMinor: number
  entryIds: string[]
  skipped: { noAmount: number; otherCurrency: number; invoiced: number }
}

export function previewInvoice(draft: InvoiceDraft): Promise<InvoicePreview> {
  return callFunction<InvoiceDraft, InvoicePreview>('previewFakturowniaInvoice', draft)
}

export type CreatedInvoice = { invoiceId: string; number: string; externalId: number }

export function createInvoice(draft: InvoiceDraft, entryIds: string[]): Promise<CreatedInvoice> {
  return callFunction<InvoiceDraft & { entryIds: string[] }, CreatedInvoice>('createFakturowniaInvoice', {
    ...draft,
    entryIds,
  })
}

export async function correctInvoice(
  workspaceId: string,
  invoiceId: string,
  reason: string,
  timezone: string,
): Promise<CreatedInvoice | null> {
  const result = await callFunction<object, { correction: CreatedInvoice | null }>('correctFakturowniaInvoice', {
    workspaceId,
    invoiceId,
    reason,
    timezone,
  })
  return result.correction
}

export async function ignoreInvoiceChanges(workspaceId: string, invoiceId: string): Promise<number> {
  const result = await callFunction<object, { ignoredCount: number }>('ignoreInvoiceEntryChanges', {
    workspaceId,
    invoiceId,
  })
  return result.ignoredCount
}

export async function refreshInvoice(workspaceId: string, invoiceId: string): Promise<void> {
  await callFunction('refreshFakturowniaInvoice', { workspaceId, invoiceId })
}

const INVOICING_REASONS = [
  'notConnected',
  'busy',
  'clientNotFound',
  'missingBilling',
  'noCurrency',
  'noEntries',
  'tooManyEntries',
  'previewChanged',
  'invoiceNotFound',
  'notCorrectable',
  'noChanges',
  'fakturownia.unauthorized',
  'fakturownia.notFound',
  'fakturownia.validation',
  'fakturownia.noSeller',
  'fakturownia.unavailable',
  'fakturownia.unexpected',
] as const
type InvoicingReason = (typeof INVOICING_REASONS)[number]

/**
 * A message for a failed invoicing call, in the active language, followed by Fakturownia's own validation messages
 * (which name the field to fix and are in Polish).
 */
export function invoicingErrorMessage(error: unknown): string {
  const details = (error as { details?: unknown } | null)?.details
  const reason = (details as { reason?: unknown } | undefined)?.reason
  if (typeof reason !== 'string' || !(INVOICING_REASONS as readonly string[]).includes(reason)) {
    return readableError(error)
  }
  const message = i18n.t(`invoices.errors.${reason as InvoicingReason}`)
  const messages = (details as { messages?: unknown }).messages
  const extra = Array.isArray(messages) ? messages.filter((item): item is string => typeof item === 'string') : []
  return extra.length > 0 ? `${message} ${extra.join('; ')}` : message
}
