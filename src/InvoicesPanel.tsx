import { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import { useAppLanguage, useTranslation } from './i18n'
import type { Catalog } from './lib/catalog'
import { localDayString } from './lib/dates'
import { readableError } from './lib/errors'
import { formatMoney } from './lib/amounts'
import { downloadBillableSummary } from './lib/billableSummaryExport'
import {
  type FakturowniaConnection,
  type InvoiceDraft,
  type InvoiceKind,
  type InvoicePreview,
  type InvoiceRecord,
  type InvoiceTaxRate,
  type LineGrouping,
  correctInvoice,
  createInvoice,
  ignoreInvoiceChanges,
  invoiceUrl,
  invoicingErrorMessage,
  previewInvoice,
  refreshInvoice,
  subscribeToFakturowniaConnection,
  subscribeToInvoices,
} from './lib/invoicing'
import { DEFAULT_TAX_RATE, INVOICE_TAX_RATES, LINE_GROUPINGS, quantityText } from '../shared/invoicing'
import { EmptyText, FormMessage, ListRow, SectionCard, SectionHeading, SelectField } from './ui'

type Props = { workspaceId: string; catalog: Catalog; onOpenSettings: () => void }

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

function lastMonth(): { startDay: string; endDay: string } {
  const today = new Date()
  return {
    startDay: localDayString(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    endDay: localDayString(new Date(today.getFullYear(), today.getMonth(), 0)),
  }
}

/** Invoices in Fakturownia for the workspace owner (the invoicing feature): create, then follow changes. */
export function InvoicesPanel({ workspaceId, catalog, onOpenSettings }: Props) {
  const { t } = useTranslation()
  const [connection, setConnection] = useState<FakturowniaConnection | null | undefined>(undefined)
  const [invoices, setInvoices] = useState<InvoiceRecord[] | null>(null)
  const [error, setError] = useState('')

  useEffect(
    () =>
      subscribeToFakturowniaConnection(workspaceId, setConnection, (loadError) => setError(readableError(loadError))),
    [workspaceId],
  )
  useEffect(
    () => subscribeToInvoices(workspaceId, setInvoices, (loadError) => setError(readableError(loadError))),
    [workspaceId],
  )

  return (
    <>
      <SectionCard labelledBy="invoices-heading">
        <SectionHeading
          id="invoices-heading"
          level={1}
          kicker={t('invoices.kicker')}
          title={t('invoices.title')}
          description={t('invoices.description')}
        />
        {error && <FormMessage severity="error">{error}</FormMessage>}
        {connection === null && (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 2, alignItems: { sm: 'center' } }}>
            <Typography variant="body2">{t('invoices.notConnected')}</Typography>
            <Button variant="outlined" onClick={onOpenSettings}>
              {t('invoices.openSettings')}
            </Button>
          </Stack>
        )}
        {connection && <CreateInvoiceForm workspaceId={workspaceId} catalog={catalog} connection={connection} />}
      </SectionCard>
      <InvoiceList workspaceId={workspaceId} invoices={invoices} connection={connection ?? null} />
    </>
  )
}

function CreateInvoiceForm({
  workspaceId,
  catalog,
  connection,
}: {
  workspaceId: string
  catalog: Catalog
  connection: FakturowniaConnection
}) {
  const { t } = useTranslation()
  const language = useAppLanguage()
  const [range, setRange] = useState(lastMonth)
  const [clientId, setClientId] = useState('')
  const [grouping, setGrouping] = useState<LineGrouping>('project')
  const [kind, setKind] = useState<InvoiceKind>('vat')
  const [taxRate, setTaxRate] = useState<InvoiceTaxRate>(connection.lastTaxRate ?? DEFAULT_TAX_RATE)
  const [singleLineName, setSingleLineName] = useState(() => t('invoices.create.defaultLineName'))
  const [preview, setPreview] = useState<{ key: string; draft: InvoiceDraft; result: InvoicePreview } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const clients = catalog.clients.filter((client) => !client.archived)
  const draft: InvoiceDraft = {
    workspaceId,
    clientId,
    startDay: range.startDay,
    endDay: range.endDay,
    timezone: browserTimeZone(),
    grouping,
    kind,
    taxRate,
    singleLineName: singleLineName.trim(),
    noProjectName: t('invoices.create.noProject'),
  }
  const key = JSON.stringify(draft)
  const current = preview?.key === key ? preview.result : null
  const canCreate = current !== null && current.missing.length === 0 && current.lines.length > 0 && !!current.currency

  function validate(): boolean {
    if (!clientId) {
      setError(t('invoices.create.chooseClient'))
      return false
    }
    if (!range.startDay || !range.endDay || range.startDay > range.endDay) {
      setError(t('reports.invalidRange'))
      return false
    }
    if (grouping === 'single' && !draft.singleLineName) {
      setError(t('invoices.create.lineNameRequired'))
      return false
    }
    return true
  }

  async function runPreview() {
    setError('')
    setNotice('')
    if (!validate()) return
    setPending(true)
    try {
      setPreview({ key, draft, result: await previewInvoice(draft) })
    } catch (previewError) {
      setError(invoicingErrorMessage(previewError))
    } finally {
      setPending(false)
    }
  }

  async function runDownloadSummary() {
    setError('')
    setNotice('')
    if (!validate()) return
    const client = clients.find((candidate) => candidate.id === clientId)
    if (!client) return
    setPending(true)
    try {
      const summary = await downloadBillableSummary({
        workspaceId,
        client,
        startDay: range.startDay,
        endDay: range.endDay,
        grouping,
        singleLineName: draft.singleLineName,
      })
      setNotice(
        [
          t('reports.billableSummary.exported', { count: summary.entryCount }),
          summary.withoutAmount > 0 ? t('reports.billableSummary.withoutAmount', { count: summary.withoutAmount }) : '',
        ]
          .filter(Boolean)
          .join(' '),
      )
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : t('reports.billableSummary.failed'))
    } finally {
      setPending(false)
    }
  }

  async function runCreate() {
    if (!preview || !current) return
    setError('')
    setNotice('')
    setPending(true)
    try {
      const created = await createInvoice(preview.draft, current.entryIds)
      setPreview(null)
      setNotice(t('invoices.create.created', { number: created.number }))
    } catch (createError) {
      setError(invoicingErrorMessage(createError))
    } finally {
      setPending(false)
    }
  }

  const taxLabel = (rate: InvoiceTaxRate) =>
    rate === 'zw' || rate === 'np' ? t(`invoices.taxRates.${rate}`) : `${rate}%`
  const money = (minor: number) => (current?.currency ? formatMoney(minor, current.currency, language) : '')

  return (
    <Box sx={{ mt: 2.5 }}>
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && <FormMessage severity="success">{notice}</FormMessage>}
      <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' } }}>
        <SelectField
          label={t('reports.filters.client')}
          value={clientId}
          onChange={(event) => setClientId(event.target.value)}
          required
        >
          <option value="">{t('invoices.create.chooseClient')}</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('invoices.create.taxRate')}
          value={taxRate}
          onChange={(event) => setTaxRate(event.target.value as InvoiceTaxRate)}
        >
          {INVOICE_TAX_RATES.map((rate) => (
            <option key={rate} value={rate}>
              {taxLabel(rate)}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('reports.filters.from')}
          type="date"
          value={range.startDay}
          onChange={(event) => setRange((value) => ({ ...value, startDay: event.target.value }))}
          slotProps={{ inputLabel: { shrink: true } }}
        />
        <TextField
          label={t('reports.filters.through')}
          type="date"
          value={range.endDay}
          onChange={(event) => setRange((value) => ({ ...value, endDay: event.target.value }))}
          slotProps={{ inputLabel: { shrink: true } }}
        />
      </Box>
      <Typography variant="body2" component="p" sx={{ mt: 2, mb: 0.5 }} id="invoice-kind-label">
        {t('invoices.create.kind')}
      </Typography>
      <ToggleButtonGroup
        aria-labelledby="invoice-kind-label"
        exclusive
        size="small"
        color="primary"
        value={kind}
        onChange={(_, next: InvoiceKind | null) => next && setKind(next)}
      >
        <ToggleButton value="vat">{t('invoices.kinds.vat')}</ToggleButton>
        <ToggleButton value="proforma">{t('invoices.kinds.proforma')}</ToggleButton>
      </ToggleButtonGroup>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
        {t(`invoices.create.${kind}Help`)}
      </Typography>
      <Typography variant="body2" component="p" sx={{ mt: 2, mb: 0.5 }} id="invoice-grouping-label">
        {t('invoices.create.grouping')}
      </Typography>
      <ToggleButtonGroup
        aria-labelledby="invoice-grouping-label"
        exclusive
        size="small"
        color="primary"
        value={grouping}
        onChange={(_, next: LineGrouping | null) => next && setGrouping(next)}
        sx={{ flexWrap: 'wrap' }}
      >
        {LINE_GROUPINGS.map((value) => (
          <ToggleButton key={value} value={value}>
            {t(`invoices.groupings.${value}`)}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {grouping === 'single' && (
        <TextField
          label={t('invoices.create.lineName')}
          value={singleLineName}
          onChange={(event) => setSingleLineName(event.target.value)}
          sx={{ mt: 2, display: 'flex', maxWidth: 460 }}
          slotProps={{ htmlInput: { maxLength: 200 } }}
        />
      )}
      <Stack direction="row" spacing={1.5} sx={{ mt: 2.5 }}>
        <Button variant="outlined" onClick={() => void runPreview()} disabled={pending}>
          {t('invoices.create.preview')}
        </Button>
        <Button variant="contained" onClick={() => void runCreate()} disabled={pending || !canCreate}>
          {t(`invoices.create.create.${kind}`)}
        </Button>
        <Button variant="text" onClick={() => void runDownloadSummary()} disabled={pending}>
          {t('invoices.create.downloadSummary')}
        </Button>
      </Stack>
      {current && (
        <Box role="status" sx={{ mt: 2.5 }}>
          {current.missing.length > 0 && (
            <FormMessage severity="error">
              {t('invoices.create.missing', {
                fields: current.missing.map((field) => t(`clientBilling.missing.${field}`)).join(', '),
              })}
            </FormMessage>
          )}
          {!current.currency && <FormMessage severity="error">{t('invoices.errors.noCurrency')}</FormMessage>}
          {current.lines.length === 0 ? (
            <EmptyText>{t('invoices.create.empty')}</EmptyText>
          ) : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label={t('invoices.create.previewTable')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('invoices.columns.line')}</TableCell>
                    <TableCell align="right">{t('invoices.columns.hours')}</TableCell>
                    <TableCell align="right">{t('invoices.columns.rate')}</TableCell>
                    <TableCell align="right">{t('invoices.columns.net')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {current.lines.map((line) => (
                    <TableRow key={line.key}>
                      <TableCell sx={{ overflowWrap: 'anywhere' }}>{line.name}</TableCell>
                      <TableCell align="right">{quantityText(line.quantityHundredths)}</TableCell>
                      <TableCell align="right">{money(line.priceNetMinor)}</TableCell>
                      <TableCell align="right">{money(line.totalNetMinor)}</TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell colSpan={3} sx={{ fontWeight: 600 }}>
                      {t('invoices.columns.totalNet', { taxRate: taxLabel(taxRate) })}
                    </TableCell>
                    <TableCell align="right" sx={{ fontWeight: 600 }}>
                      {money(current.totalNetMinor)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </Box>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t('invoices.create.summary', {
              count: current.entryIds.length,
              invoiced: current.skipped.invoiced,
              noAmount: current.skipped.noAmount,
              otherCurrency: current.skipped.otherCurrency,
            })}
          </Typography>
        </Box>
      )}
    </Box>
  )
}

function InvoiceList({
  workspaceId,
  invoices,
  connection,
}: {
  workspaceId: string
  invoices: InvoiceRecord[] | null
  connection: FakturowniaConnection | null
}) {
  const { t } = useTranslation()
  const language = useAppLanguage()
  const [pendingId, setPendingId] = useState('')
  const [correcting, setCorrecting] = useState<{ id: string; reason: string } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function act(invoiceId: string, work: () => Promise<string>) {
    setError('')
    setNotice('')
    setPendingId(invoiceId)
    try {
      setNotice(await work())
    } catch (actionError) {
      setError(invoicingErrorMessage(actionError))
    } finally {
      setPendingId('')
    }
  }

  function submitCorrection(invoice: InvoiceRecord) {
    const reason = correcting?.reason.trim() ?? ''
    if (!reason) {
      setError(t('invoices.changes.reasonRequired'))
      return
    }
    void act(invoice.id, async () => {
      const correction = await correctInvoice(workspaceId, invoice.id, reason, browserTimeZone())
      setCorrecting(null)
      return correction
        ? t('invoices.changes.corrected', { number: correction.number })
        : t('invoices.changes.recordedWithoutCorrection')
    })
  }

  return (
    <SectionCard labelledBy="invoice-list-heading">
      <SectionHeading
        id="invoice-list-heading"
        kicker={t('invoices.list.kicker')}
        title={t('invoices.list.title')}
        description={t('invoices.list.description')}
      />
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && <FormMessage severity="success">{notice}</FormMessage>}
      {invoices !== null && invoices.length === 0 && <EmptyText>{t('invoices.list.empty')}</EmptyText>}
      {invoices?.map((invoice) => (
        <ListRow key={invoice.id} sx={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ justifyContent: 'space-between', alignItems: { sm: 'center' } }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {invoice.number ?? t('invoices.list.unconfirmed')} · {invoice.clientName}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t(`invoices.kinds.${invoice.kind}`)}
                {invoice.correctsNumber && ` · ${t('invoices.list.corrects', { number: invoice.correctsNumber })}`}
                {` · ${invoice.startDay} – ${invoice.endDay} · `}
                {formatMoney(invoice.totalNetMinor, invoice.currency, language)} {t('invoices.list.net')}
                {invoice.govStatus && ` · KSeF: ${invoice.govStatus}`}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1} sx={{ flexShrink: 0, alignItems: 'center' }}>
              {connection && invoice.token && (
                <Link href={invoiceUrl(connection.subdomain, invoice.token)} target="_blank" rel="noopener noreferrer">
                  {t('invoices.list.open')}
                </Link>
              )}
              {connection && invoice.externalId !== null && (
                <Button
                  size="small"
                  onClick={() =>
                    void act(invoice.id, async () => {
                      await refreshInvoice(workspaceId, invoice.id)
                      return t('invoices.list.refreshed')
                    })
                  }
                  disabled={pendingId === invoice.id}
                >
                  {t('invoices.list.refresh')}
                </Button>
              )}
            </Stack>
          </Stack>
          {invoice.changedCount > 0 && (
            <Box sx={{ mt: 1.5 }}>
              <Chip
                color="warning"
                variant="outlined"
                label={t('invoices.changes.count', { count: invoice.changedCount })}
              />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {invoice.kind === 'vat' ? t('invoices.changes.vatHelp') : t('invoices.changes.proformaHelp')}
              </Typography>
              {correcting?.id === invoice.id ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1.5 }}>
                  <TextField
                    size="small"
                    label={t('invoices.changes.reason')}
                    value={correcting.reason}
                    onChange={(event) => setCorrecting({ id: invoice.id, reason: event.target.value })}
                    slotProps={{ htmlInput: { maxLength: 500 } }}
                    sx={{ flex: 1 }}
                  />
                  <Button
                    variant="contained"
                    onClick={() => submitCorrection(invoice)}
                    disabled={pendingId === invoice.id}
                  >
                    {t('invoices.changes.createCorrection')}
                  </Button>
                  <Button onClick={() => setCorrecting(null)} disabled={pendingId === invoice.id}>
                    {t('common.cancel')}
                  </Button>
                </Stack>
              ) : (
                <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
                  {invoice.kind === 'vat' && connection && (
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={() => setCorrecting({ id: invoice.id, reason: t('invoices.changes.defaultReason') })}
                      disabled={pendingId === invoice.id}
                    >
                      {t('invoices.changes.correct')}
                    </Button>
                  )}
                  <Button
                    size="small"
                    onClick={() =>
                      void act(invoice.id, async () => {
                        const count = await ignoreInvoiceChanges(workspaceId, invoice.id)
                        return t('invoices.changes.ignored', { count })
                      })
                    }
                    disabled={pendingId === invoice.id}
                  >
                    {t('invoices.changes.ignore')}
                  </Button>
                </Stack>
              )}
            </Box>
          )}
        </ListRow>
      ))}
    </SectionCard>
  )
}
