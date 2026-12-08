// Invoices from billable hours (the invoicing feature), shared by the web app and Cloud Functions. Pure: no Firebase,
// no i18n, no network. functions/src/invoicing holds the Fakturownia client and the Firestore side.
//
// An invoice line groups a client's billable entries by project, by project and task, or into one line, and also by
// hourly rate, so every line has one net unit price and its quantity is hours. Quantities are kept in hundredths of an
// hour, the precision an invoice shows, and a line's net total is quantity × unit price, which is what the invoicing
// tool computes too.

import type { ClientBilling, PersonBillingDetails, TaxIdKind } from './clientBilling'

/** The documents Tickness creates: an issued VAT invoice, or a proforma the user converts in Fakturownia. */
export type InvoiceKind = 'vat' | 'proforma'
export const INVOICE_KINDS: readonly InvoiceKind[] = ['vat', 'proforma']

/** How billable entries become invoice lines. */
export type LineGrouping = 'project' | 'projectTask' | 'single'
export const LINE_GROUPINGS: readonly LineGrouping[] = ['project', 'projectTask', 'single']

/** VAT rates Fakturownia accepts on a position: percentages, `zw` (exempt) and `np` (not subject, e.g. reverse charge). */
export const INVOICE_TAX_RATES = ['23', '8', '5', '0', 'zw', 'np'] as const
export type InvoiceTaxRate = (typeof INVOICE_TAX_RATES)[number]
export const DEFAULT_TAX_RATE: InvoiceTaxRate = '23'

export function isInvoiceTaxRate(value: unknown): value is InvoiceTaxRate {
  return typeof value === 'string' && (INVOICE_TAX_RATES as readonly string[]).includes(value)
}

/** The most entries one invoice may cover; a longer range has to be split. */
export const MAX_INVOICE_ENTRIES = 2000

/** Line names are capped to what Fakturownia shows comfortably on a position. */
export const MAX_LINE_NAME_LENGTH = 200

/** A completed billable entry with its stored rate, ready to be put on an invoice line. */
export type InvoiceableEntry = {
  id: string
  projectId: string | null
  projectName: string
  taskId: string | null
  taskName: string
  durationSeconds: number
  hourlyRateMinor: number
}

/** One invoice line. `durationSeconds` is the exact sum; `quantityHundredths` is the rounded quantity in hours × 100. */
export type InvoiceLine = {
  key: string
  name: string
  durationSeconds: number
  quantityHundredths: number
  priceNetMinor: number
  totalNetMinor: number
  entryIds: string[]
}

/** Seconds as hundredths of an hour, rounded half up: 1 h 20 min → 133 (1.33 h). */
export function hoursHundredths(seconds: number): number {
  return Math.round(seconds / 36)
}

/** A line's net total in minor units: quantity × unit price, rounded half away from zero. */
export function lineTotalMinor(quantityHundredths: number, priceNetMinor: number): number {
  const total = (Math.abs(quantityHundredths) * priceNetMinor) / 100
  return Math.sign(quantityHundredths) * Math.round(total)
}

/**
 * A line's gross total in minor units: the net total plus its VAT, rounded half away from zero. Exempt (zw) and
 * not-subject (np) lines carry no VAT. Dividing the result by 1 + rate always rounds back to the same net total.
 */
export function lineGrossMinor(totalNetMinor: number, tax: InvoiceTaxRate): number {
  const percent = tax === 'zw' || tax === 'np' ? 0 : Number(tax)
  const vat = Math.sign(totalNetMinor) * Math.round((Math.abs(totalNetMinor) * percent) / 100)
  return totalNetMinor + vat
}

/** Hundredths of an hour as the decimal quantity sent to Fakturownia: 133 → "1.33". */
export function quantityText(quantityHundredths: number): string {
  const sign = quantityHundredths < 0 ? '-' : ''
  const value = Math.abs(quantityHundredths)
  return `${sign}${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`
}

/** Minor units as a decimal amount for Fakturownia: 15050 → "150.50". */
export function minorText(minor: number): string {
  return quantityText(minor)
}

/**
 * The line an entry belongs to under a grouping. The rate is part of the key, so an entry whose rate changes after
 * invoicing no longer belongs to its line.
 */
export function lineKey(
  entry: Pick<InvoiceableEntry, 'projectId' | 'taskId' | 'hourlyRateMinor'>,
  grouping: LineGrouping,
): string {
  const project = entry.projectId ?? '-'
  const group =
    grouping === 'single' ? 'all' : grouping === 'project' ? `p:${project}` : `p:${project}/t:${entry.taskId ?? '-'}`
  return `${group}|r:${entry.hourlyRateMinor}`
}

export type LineNames = {
  /** The name of the single line, typed by the owner. */
  single: string
  /** Used for entries without a project. */
  noProject: string
}

function lineName(entry: InvoiceableEntry, grouping: LineGrouping, names: LineNames): string {
  if (grouping === 'single') return names.single
  const project = entry.projectId ? entry.projectName.trim() || names.noProject : names.noProject
  if (grouping === 'project' || !entry.taskId || !entry.taskName.trim()) return project
  return `${project} – ${entry.taskName.trim()}`
}

/** Groups entries into lines, sorted by name and then by unit price, so the preview and the invoice match. */
export function buildInvoiceLines(
  entries: readonly InvoiceableEntry[],
  grouping: LineGrouping,
  names: LineNames,
): InvoiceLine[] {
  const lines = new Map<string, InvoiceLine>()
  for (const entry of entries) {
    const key = lineKey(entry, grouping)
    let line = lines.get(key)
    if (!line) {
      line = {
        key,
        name: lineName(entry, grouping, names).slice(0, MAX_LINE_NAME_LENGTH),
        durationSeconds: 0,
        quantityHundredths: 0,
        priceNetMinor: entry.hourlyRateMinor,
        totalNetMinor: 0,
        entryIds: [],
      }
      lines.set(key, line)
    }
    line.durationSeconds += entry.durationSeconds
    line.entryIds.push(entry.id)
  }
  return [...lines.values()]
    .map((line) => {
      const quantityHundredths = hoursHundredths(line.durationSeconds)
      return { ...line, quantityHundredths, totalNetMinor: lineTotalMinor(quantityHundredths, line.priceNetMinor) }
    })
    .filter((line) => line.quantityHundredths > 0)
    .sort((a, b) => a.name.localeCompare(b.name) || a.priceNetMinor - b.priceNetMinor || a.key.localeCompare(b.key))
}

/** The net total of lines in minor units. */
export function invoiceTotalMinor(lines: readonly Pick<InvoiceLine, 'totalNetMinor'>[]): number {
  return lines.reduce((total, line) => total + line.totalNetMinor, 0)
}

/** Fakturownia's `buyer_tax_no_kind`: empty for a Polish NIP, `nip_ue` for an EU VAT number. */
export function fakturowniaTaxNoKind(kind: TaxIdKind): '' | 'nip_ue' | 'other' | 'empty' {
  switch (kind) {
    case 'nip':
      return ''
    case 'euVat':
      return 'nip_ue'
    case 'other':
      return 'other'
    case 'none':
      return 'empty'
  }
}

export type FakturowniaBuyer = Record<string, string | boolean>

/** The `buyer_*` fields of a Fakturownia invoice for a client's billing details. */
export function fakturowniaBuyer(
  clientName: string,
  billing: ClientBilling,
  person: PersonBillingDetails | undefined,
): FakturowniaBuyer {
  if (billing.buyerType === 'company') {
    return {
      buyer_company: true,
      buyer_name: billing.legalName.trim() || clientName,
      buyer_tax_no: billing.taxIdKind === 'none' ? '' : billing.taxId,
      buyer_tax_no_kind: fakturowniaTaxNoKind(billing.taxIdKind),
      buyer_street: billing.street,
      buyer_post_code: billing.postcode,
      buyer_city: billing.city,
      buyer_country: billing.country,
      buyer_email: billing.email,
    }
  }
  const firstName = person?.firstName ?? ''
  const lastName = person?.lastName ?? ''
  return {
    buyer_company: false,
    buyer_name: `${firstName} ${lastName}`.trim() || clientName,
    buyer_first_name: firstName,
    buyer_last_name: lastName,
    buyer_tax_no_kind: 'empty',
    buyer_street: person?.street ?? '',
    buyer_post_code: person?.postcode ?? '',
    buyer_city: person?.city ?? '',
    buyer_country: billing.country,
    buyer_email: person?.email ?? '',
  }
}

/**
 * A Fakturownia account prefix: the `SUBDOMAIN` of `SUBDOMAIN.fakturownia.pl`. Lower-case letters, digits and inner
 * dashes only, so it can never change the host the Functions call.
 */
export function normalizeSubdomain(value: string): string | null {
  let subdomain = value.trim().toLowerCase()
  subdomain = subdomain.replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  subdomain = subdomain.replace(/\.fakturownia\.pl$/, '')
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain) ? subdomain : null
}

/** What the change tracking saw last for an invoiced entry. */
export type InvoicedEntryState = {
  /** Whether the entry still belongs to its invoice line: same client, line and rate, still billable, not deleted. */
  belongs: boolean
  durationSeconds: number
}

/** `ok`: as invoiced; `changed`: edited after invoicing; `ignored`: the owner kept the invoice as it is. */
export type InvoicedEntryStatus = 'pending' | 'ok' | 'changed' | 'ignored'

/** The status of an invoiced entry after a change, given what it was invoiced for and any ignored change. */
export function invoicedEntryStatus(
  billedSeconds: number,
  current: InvoicedEntryState,
  ignored: InvoicedEntryState | null,
): Exclude<InvoicedEntryStatus, 'pending'> {
  if (current.belongs && current.durationSeconds === billedSeconds) return 'ok'
  if (ignored && ignored.belongs === current.belongs && ignored.durationSeconds === current.durationSeconds) {
    return 'ignored'
  }
  return 'changed'
}
