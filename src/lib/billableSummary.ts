// The billable summary export (the invoicing feature): a client's billable hours for a period as invoice lines in a
// CSV file, for any invoicing tool. No Firebase here, so the Reports and Invoices pages and tests can use it freely.
//
// Lines are built exactly like a Fakturownia invoice's (shared/invoicing.ts): grouped per project, per project and
// task, or into one line, split by hourly rate, with hours rounded to 0.01 h per line and amount = hours × rate. So a
// summary and an invoice for the same client and period show the same lines and totals.

import { i18n } from '../i18n'
import {
  buildInvoiceLines,
  invoiceTotalMinor,
  quantityText,
  type InvoiceableEntry,
  type InvoiceLine,
  type LineGrouping,
  type LineNames,
} from '../../shared/invoicing'
import type { ClientBilling, PersonBillingDetails } from '../../shared/clientBilling'
import type { EntryAmount } from './amounts'
import { entrySeconds } from '../../shared/reportSummary'
import { csvField, csvMoney } from './reportFormat'
import type { TimeEntry } from './timeEntries'

/** A completed billable entry with its stored rate and currency. */
export type SummaryEntry = InvoiceableEntry & { currency: string }

/** One currency's lines and totals; a client billed in several currencies has one group per currency. */
export type SummaryCurrencyGroup = {
  currency: string
  lines: Omit<InvoiceLine, 'entryIds'>[]
  quantityHundredths: number
  totalMinor: number
}

export type BillableSummary = {
  groups: SummaryCurrencyGroup[]
  /** Entries on the summary's lines. */
  entryCount: number
  /** Completed billable entries left out because they have no amount (no rate or currency when they were saved). */
  withoutAmount: number
}

/**
 * The completed billable entries of `entries` that have an amount, ready for summary lines, and how many completed
 * billable entries have none.
 */
export function summaryEntries(
  entries: readonly TimeEntry[],
  amounts: ReadonlyMap<string, EntryAmount>,
): { entries: SummaryEntry[]; withoutAmount: number } {
  const result: SummaryEntry[] = []
  let withoutAmount = 0
  for (const entry of entries) {
    if (!entry.billable || entry.endAt === null) continue
    const amount = amounts.get(entry.id)
    if (!amount) {
      withoutAmount += 1
      continue
    }
    result.push({
      id: entry.id,
      projectId: entry.projectId ?? null,
      projectName: entry.projectName ?? '',
      taskId: entry.taskId ?? null,
      taskName: entry.taskName ?? '',
      durationSeconds: entrySeconds(entry),
      hourlyRateMinor: amount.hourlyRateMinor,
      currency: amount.currency,
    })
  }
  return { entries: result, withoutAmount }
}

/** Groups entries into invoice lines per currency, sorted by currency code. */
export function buildBillableSummary(
  entries: readonly SummaryEntry[],
  grouping: LineGrouping,
  names: LineNames,
  withoutAmount = 0,
): BillableSummary {
  const byCurrency = new Map<string, SummaryEntry[]>()
  for (const entry of entries) {
    const list = byCurrency.get(entry.currency)
    if (list) list.push(entry)
    else byCurrency.set(entry.currency, [entry])
  }
  let entryCount = 0
  const groups = [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([currency, list]): SummaryCurrencyGroup[] => {
      const lines = buildInvoiceLines(list, grouping, names)
      if (lines.length === 0) return []
      entryCount += lines.reduce((count, line) => count + line.entryIds.length, 0)
      return [
        {
          currency,
          lines: lines.map(({ entryIds: _entryIds, ...line }) => line),
          quantityHundredths: lines.reduce((total, line) => total + line.quantityHundredths, 0),
          totalMinor: invoiceTotalMinor(lines),
        },
      ]
    })
  return { groups, entryCount, withoutAmount }
}

export type SummaryClient = {
  name: string
  billing?: ClientBilling
  /** A private person's details, readable only by owners and managers. */
  person?: PersonBillingDetails
}

/** The client's billing details as label and value rows; only filled-in fields are listed. */
function billingRows(client: SummaryClient): [string, string][] {
  const { t } = i18n
  const { billing, person } = client
  const rows: [string, string][] = [[t('reports.billableSummary.fields.client'), client.name]]
  if (!billing) return rows
  const join = (parts: (string | undefined)[], separator: string) =>
    parts
      .map((part) => part?.trim() ?? '')
      .filter(Boolean)
      .join(separator)
  const address = billing.buyerType === 'company' ? billing : person
  const buyer =
    billing.buyerType === 'company'
      ? billing.legalName.trim() || client.name
      : join([person?.firstName, person?.lastName], ' ')
  const taxId = billing.buyerType === 'company' && billing.taxIdKind !== 'none' ? billing.taxId.trim() : ''
  const email = billing.buyerType === 'company' ? billing.email : person?.email
  const candidates: [string, string][] = [
    [t('reports.billableSummary.fields.buyer'), buyer],
    [t('reports.billableSummary.fields.taxId'), taxId],
    [
      t('reports.billableSummary.fields.address'),
      join([address?.street, join([address?.postcode, address?.city], ' ')], ', '),
    ],
    [t('reports.billableSummary.fields.country'), billing.country],
    [t('reports.billableSummary.fields.email'), email?.trim() ?? ''],
  ]
  return [...rows, ...candidates.filter(([, value]) => value)]
}

/**
 * The summary as a CSV file: the client's billing details and the period as label and value rows, a blank row, then
 * one row per line (Line, Hours, Hourly rate, Currency, Amount) and a total row per currency. Comma-separated with dot
 * decimals, like the detailed export, with a BOM so spreadsheets read it as UTF-8.
 */
export function billableSummaryCsv(
  summary: BillableSummary,
  client: SummaryClient,
  period: { startDay: string; endDay: string },
): string {
  const { t } = i18n
  const row = (values: (string | number)[]) => values.map(csvField).join(',')
  const lines = [
    ...billingRows(client).map(([label, value]) => row([label, value])),
    row([t('reports.billableSummary.fields.period'), `${period.startDay} – ${period.endDay}`]),
    '',
    row([
      t('reports.billableSummary.columns.line'),
      t('reports.billableSummary.columns.hours'),
      t('reports.columns.rate'),
      t('reports.columns.currency'),
      t('reports.columns.amount'),
    ]),
  ]
  for (const group of summary.groups) {
    for (const line of group.lines) {
      lines.push(
        row([
          line.name,
          quantityText(line.quantityHundredths),
          csvMoney(line.priceNetMinor),
          group.currency,
          csvMoney(line.totalNetMinor),
        ]),
      )
    }
  }
  for (const group of summary.groups) {
    lines.push(
      row([
        t('reports.billableSummary.total'),
        quantityText(group.quantityHundredths),
        '',
        group.currency,
        csvMoney(group.totalMinor),
      ]),
    )
  }
  return `﻿${lines.join('\r\n')}\r\n`
}

/** `tickness-billable-summary-acme-corp-2026-11-01-to-2026-11-30.csv`: the client's name as a safe file-name part. */
export function billableSummaryFileName(clientName: string, startDay: string, endDay: string): string {
  const slug = clientName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `tickness-billable-summary-${slug ? `${slug}-` : ''}${startDay}-to-${endDay}.csv`
}
