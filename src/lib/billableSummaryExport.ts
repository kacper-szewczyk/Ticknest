// Downloads a client's billable summary (the invoicing feature), for owners and managers. See ./billableSummary.ts for
// the lines and the file.
import { i18n } from '../i18n'
import type { LineGrouping } from '../../shared/invoicing'
import type { EntryAmount } from './amounts'
import {
  billableSummaryCsv,
  billableSummaryFileName,
  buildBillableSummary,
  summaryEntries,
  type BillableSummary,
} from './billableSummary'
import { loadPersonBilling, type Client } from './catalog'
import { downloadBlob } from './download'
import { loadEntryAmounts } from './rates'
import { loadReportSummary } from './reports'
import type { TimeEntry } from './timeEntries'

export type BillableSummaryRequest = {
  workspaceId: string
  client: Client
  startDay: string
  endDay: string
  grouping: LineGrouping
  /** The name of the line when `grouping` is `single`. */
  singleLineName?: string
  /** Entries already loaded for this client and period (the Reports page); loaded here when left out. */
  entries?: readonly TimeEntry[]
  amounts?: ReadonlyMap<string, EntryAmount>
}

async function loadClientEntries(request: BillableSummaryRequest): Promise<TimeEntry[]> {
  const entries: TimeEntry[] = []
  await loadReportSummary(
    request.workspaceId,
    // Owners and managers read everyone's entries, so no user ID narrows the query.
    true,
    '',
    {
      startDay: request.startDay,
      endDay: request.endDay,
      userId: '',
      clientId: request.client.id,
      projectId: '',
      taskId: '',
      billable: 'yes',
    },
    (batch) => entries.push(...batch),
  )
  return entries
}

/** Builds the summary, downloads it as a CSV file and returns it, so the caller can say what it holds. */
export async function downloadBillableSummary(request: BillableSummaryRequest): Promise<BillableSummary> {
  const { client, startDay, endDay } = request
  const range = { startDay, endDay, userId: '' }
  const [entries, amounts, person] = await Promise.all([
    request.entries ?? loadClientEntries(request),
    request.amounts ?? loadEntryAmounts(request.workspaceId, range),
    client.billing?.buyerType === 'person' ? loadPersonBilling(request.workspaceId, client.id) : undefined,
  ])
  const clientEntries = entries.filter((entry) => entry.clientId === client.id)
  const prepared = summaryEntries(clientEntries, amounts)
  const summary = buildBillableSummary(
    prepared.entries,
    request.grouping,
    {
      single: request.singleLineName?.trim() || i18n.t('invoices.create.defaultLineName'),
      noProject: i18n.t('invoices.create.noProject'),
    },
    prepared.withoutAmount,
  )
  const csv = billableSummaryCsv(summary, { name: client.name, billing: client.billing, person }, { startDay, endDay })
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    billableSummaryFileName(client.name, startDay, endDay),
  )
  return summary
}
