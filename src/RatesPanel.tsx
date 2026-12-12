import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Typography from '@mui/material/Typography'
import { useAppLanguage, useTranslation } from './i18n'
import { useCurrencyOptions } from './useCodeOptions'
import type { Catalog } from './lib/catalog'
import { localDayString } from './lib/dates'
import { readableError } from './lib/errors'
import {
  type RateTarget,
  type RecalculationResult,
  type WorkspaceRates,
  clearRate,
  recalculateEntryRates,
  saveRate,
  saveWorkspaceRate,
  subscribeToRates,
} from './lib/rates'
import { formatMoney } from './lib/amounts'
import { subscribeToWorkspaceMembers, type WorkspaceMember } from './lib/workspaces'
import { parseRateInput, rateDocumentId, rateInputValue } from '../shared/billableRates'
import { EmptyState, FormMessage, ListRow, SectionCard, SectionHeading, SelectField } from './ui'

type Props = { workspaceId: string; currentUserId: string; catalog: Catalog }
type TargetRate = Exclude<RateTarget, { level: 'workspace' }>

function memberName(member: WorkspaceMember): string {
  return member.displayName || member.email
}

/** Rates for owners and managers (the invoicing feature): defaults, overrides per level, and recalculation. */
export function RatesPanel({ workspaceId, currentUserId, catalog }: Props) {
  const { t } = useTranslation()
  const [rates, setRates] = useState<WorkspaceRates | null>(null)
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [error, setError] = useState('')

  useEffect(
    () => subscribeToRates(workspaceId, setRates, (loadError) => setError(readableError(loadError))),
    [workspaceId],
  )
  useEffect(
    () => subscribeToWorkspaceMembers(workspaceId, setMembers, (loadError) => setError(readableError(loadError))),
    [workspaceId],
  )

  const activeMembers = members.filter((member) => member.status !== 'removed')
  const clients = catalog.clients.filter((client) => !client.archived)
  const projects = catalog.projects.filter((project) => !project.archived)
  const currency = rates?.currency ?? null
  const ready = rates !== null && currency !== null

  const rateFor = (target: TargetRate) => rates?.rates.get(rateDocumentId(target))?.hourlyRateMinor ?? null
  const memberProjectRates = [...(rates?.rates.values() ?? [])].filter((rate) => rate.level === 'memberProject')

  return (
    <>
      <SectionCard labelledBy="rates-heading">
        <SectionHeading
          id="rates-heading"
          level={1}
          kicker={t('rates.kicker')}
          title={t('rates.title')}
          description={t('rates.description')}
        />
        {error && <FormMessage severity="error">{error}</FormMessage>}
        {rates && (
          <DefaultsForm
            workspaceId={workspaceId}
            currentUserId={currentUserId}
            currency={currency}
            defaultRate={rates.rates.get('workspace')?.hourlyRateMinor ?? null}
          />
        )}
      </SectionCard>

      <SectionCard labelledBy="rates-overrides-heading">
        <SectionHeading
          id="rates-overrides-heading"
          kicker={t('rates.overridesKicker')}
          title={t('rates.overridesTitle')}
          description={t('rates.precedence')}
        />
        {!ready && rates && <FormMessage severity="error">{t('rates.needsCurrency')}</FormMessage>}
        <RateGroup title={t('rates.groups.clients')} empty={t('rates.noClients')} emptyHint={t('rates.noClientsHint')}>
          {clients.map((client) => (
            <RateRow
              key={client.id}
              label={client.name}
              caption={client.billing?.currency ? t('rates.billedIn', { currency: client.billing.currency }) : ''}
              value={rateFor({ level: 'client', clientId: client.id })}
              disabled={!ready}
              onSave={(rate) => saveRate(workspaceId, currentUserId, { level: 'client', clientId: client.id }, rate)}
              onClear={() => clearRate(workspaceId, { level: 'client', clientId: client.id })}
            />
          ))}
        </RateGroup>
        <RateGroup
          title={t('rates.groups.projects')}
          empty={t('rates.noProjects')}
          emptyHint={t('rates.noProjectsHint')}
        >
          {projects.map((project) => (
            <RateRow
              key={project.id}
              label={project.name}
              caption={catalog.clients.find((client) => client.id === project.clientId)?.name ?? ''}
              value={rateFor({ level: 'project', projectId: project.id })}
              disabled={!ready}
              onSave={(rate) => saveRate(workspaceId, currentUserId, { level: 'project', projectId: project.id }, rate)}
              onClear={() => clearRate(workspaceId, { level: 'project', projectId: project.id })}
            />
          ))}
        </RateGroup>
        <RateGroup title={t('rates.groups.members')} empty={t('rates.noMembers')}>
          {activeMembers.map((member) => (
            <RateRow
              key={member.uid}
              label={memberName(member)}
              caption=""
              value={rateFor({ level: 'member', userId: member.uid })}
              disabled={!ready}
              onSave={(rate) => saveRate(workspaceId, currentUserId, { level: 'member', userId: member.uid }, rate)}
              onClear={() => clearRate(workspaceId, { level: 'member', userId: member.uid })}
            />
          ))}
        </RateGroup>
        <RateGroup title={t('rates.groups.memberProjects')} empty={t('rates.noMemberProjects')}>
          {memberProjectRates.map((rate) => {
            const target: TargetRate = {
              level: 'memberProject',
              userId: rate.userId ?? '',
              projectId: rate.projectId ?? '',
            }
            const member = members.find((item) => item.uid === rate.userId)
            const project = catalog.projects.find((item) => item.id === rate.projectId)
            return (
              <RateRow
                key={rate.id}
                label={member ? memberName(member) : t('reports.unknownUser')}
                caption={project?.name ?? ''}
                value={rate.hourlyRateMinor}
                disabled={!ready}
                onSave={(value) => saveRate(workspaceId, currentUserId, target, value)}
                onClear={() => clearRate(workspaceId, target)}
              />
            )
          })}
        </RateGroup>
        <AddMemberProjectRate
          members={activeMembers}
          projects={projects}
          disabled={!ready}
          onAdd={(userId, projectId, rate) =>
            saveRate(workspaceId, currentUserId, { level: 'memberProject', userId, projectId }, rate)
          }
        />
      </SectionCard>

      <RecalculateSection workspaceId={workspaceId} catalog={catalog} members={activeMembers} disabled={!ready} />
    </>
  )
}

function DefaultsForm({
  workspaceId,
  currentUserId,
  currency,
  defaultRate,
}: {
  workspaceId: string
  currentUserId: string
  currency: string | null
  defaultRate: number | null
}) {
  const { t } = useTranslation()
  const currencies = useCurrencyOptions()
  const savedCurrency = currency ?? ''
  const savedRate = defaultRate === null ? '' : rateInputValue(defaultRate)
  const [currencyDraft, setCurrencyDraft] = useState(savedCurrency)
  const [rateDraft, setRateDraft] = useState(savedRate)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  // Reset the drafts when the stored defaults change (this save, another tab, another owner) without remounting,
  // so the notice from a save stays on screen.
  const [lastSaved, setLastSaved] = useState({ currency: savedCurrency, rate: savedRate })
  if (savedCurrency !== lastSaved.currency || savedRate !== lastSaved.rate) {
    setLastSaved({ currency: savedCurrency, rate: savedRate })
    setCurrencyDraft(savedCurrency)
    setRateDraft(savedRate)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!/^[A-Z]{3}$/.test(currencyDraft)) {
      setError(t('rates.errors.currency'))
      return
    }
    const rate = rateDraft.trim() === '' ? null : parseRateInput(rateDraft)
    if (rateDraft.trim() !== '' && rate === null) {
      setError(t('rates.errors.rate'))
      return
    }
    setPending(true)
    try {
      await saveWorkspaceRate(workspaceId, currentUserId, currencyDraft, rate)
      setNotice(t('rates.saved'))
    } catch (saveError) {
      setError(readableError(saveError))
    } finally {
      setPending(false)
    }
  }

  return (
    <Box
      component="form"
      onSubmit={(event: FormEvent<HTMLFormElement>) => void handleSubmit(event)}
      sx={{ display: 'grid', gap: 2, mt: 2.5, maxWidth: 460 }}
    >
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && (
        <FormMessage severity="success" testId="rates-defaults-notice">
          {notice}
        </FormMessage>
      )}
      <SelectField
        label={t('rates.defaultCurrency')}
        value={currencyDraft}
        onChange={(event) => setCurrencyDraft(event.target.value)}
        helperText={t('rates.defaultCurrencyHelp')}
        required
        disabled={pending}
        slotProps={{ htmlInput: { 'data-testid': 'rates-default-currency' } }}
      >
        <option value="">{t('rates.chooseCurrency')}</option>
        {currencies.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <TextField
        label={t('rates.defaultRate')}
        value={rateDraft}
        onChange={(event) => setRateDraft(event.target.value)}
        helperText={t('rates.defaultRateHelp')}
        disabled={pending}
        slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 13, 'data-testid': 'rates-default-rate' } }}
      />
      <div>
        <Button variant="contained" type="submit" disabled={pending} data-testid="rates-save-defaults">
          {t('rates.saveDefaults')}
        </Button>
      </div>
    </Box>
  )
}

function RateGroup({
  title,
  empty,
  emptyHint,
  children,
}: {
  title: string
  empty: string
  emptyHint?: string
  children: ReactNode[]
}) {
  return (
    <Box component="section" sx={{ mt: 3 }}>
      <Typography variant="subtitle1" component="h3" sx={{ fontWeight: 650 }}>
        {title}
      </Typography>
      {children.length === 0 ? <EmptyState icon="rates" title={empty} description={emptyHint} /> : children}
    </Box>
  )
}

/** One rate override: an hourly rate field with Save and Clear. Empty means the next level down applies. */
function RateRow({
  label,
  caption,
  value,
  disabled,
  onSave,
  onClear,
}: {
  label: string
  caption: string
  value: number | null
  disabled: boolean
  onSave: (hourlyRateMinor: number) => Promise<void>
  onClear: () => Promise<void>
}) {
  const { t } = useTranslation()
  const saved = value === null ? '' : rateInputValue(value)
  const [draft, setDraft] = useState(saved)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  // Follow changes made elsewhere (another tab, another manager) while the field is not being edited.
  const [lastSaved, setLastSaved] = useState(saved)
  if (saved !== lastSaved) {
    setLastSaved(saved)
    setDraft(saved)
  }

  async function run(action: () => Promise<void>) {
    setPending(true)
    setError('')
    try {
      await action()
    } catch (saveError) {
      setError(readableError(saveError))
    } finally {
      setPending(false)
    }
  }

  function save() {
    const rate = parseRateInput(draft)
    if (rate === null) {
      setError(t('rates.errors.rate'))
      return
    }
    void run(() => onSave(rate))
  }

  return (
    <ListRow sx={{ alignItems: { xs: 'stretch', sm: 'center' }, flexDirection: { xs: 'column', sm: 'row' } }}>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          {label}
        </Typography>
        {caption && (
          <Typography variant="caption" color="text.secondary">
            {caption}
          </Typography>
        )}
      </Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start', flex: '0 0 auto' }}>
        <TextField
          size="small"
          label={t('rates.hourlyRate')}
          placeholder={t('rates.inherit')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          error={!!error}
          helperText={error || undefined}
          disabled={disabled || pending}
          sx={{ width: 140 }}
          slotProps={{
            htmlInput: { inputMode: 'decimal', maxLength: 13, 'aria-label': t('rates.rateFor', { name: label }) },
            inputLabel: { shrink: true },
          }}
        />
        <Button
          variant="outlined"
          onClick={save}
          disabled={disabled || pending || draft.trim() === '' || draft === saved}
          aria-label={t('rates.saveFor', { name: label })}
        >
          {t('rates.save')}
        </Button>
        <Button
          color="inherit"
          onClick={() => void run(onClear)}
          disabled={disabled || pending || value === null}
          aria-label={t('rates.clearFor', { name: label })}
        >
          {t('rates.clear')}
        </Button>
      </Stack>
    </ListRow>
  )
}

function AddMemberProjectRate({
  members,
  projects,
  disabled,
  onAdd,
}: {
  members: WorkspaceMember[]
  projects: Catalog['projects']
  disabled: boolean
  onAdd: (userId: string, projectId: string, hourlyRateMinor: number) => Promise<void>
}) {
  const { t } = useTranslation()
  const [userId, setUserId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [rate, setRate] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const value = parseRateInput(rate)
    if (!userId || !projectId || value === null) {
      setError(t('rates.errors.memberProject'))
      return
    }
    setPending(true)
    try {
      await onAdd(userId, projectId, value)
      setUserId('')
      setProjectId('')
      setRate('')
    } catch (saveError) {
      setError(readableError(saveError))
    } finally {
      setPending(false)
    }
  }

  return (
    <Box
      component="form"
      onSubmit={(event: FormEvent<HTMLFormElement>) => void handleSubmit(event)}
      aria-label={t('rates.addMemberProject')}
      sx={{ display: 'grid', gap: 1.5, mt: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 140px auto' } }}
    >
      {error && (
        <Box sx={{ gridColumn: '1 / -1' }}>
          <FormMessage severity="error">{error}</FormMessage>
        </Box>
      )}
      <SelectField
        size="small"
        label={t('rates.member')}
        value={userId}
        onChange={(event) => setUserId(event.target.value)}
        disabled={disabled || pending}
      >
        <option value="">{t('rates.chooseMember')}</option>
        {members.map((member) => (
          <option key={member.uid} value={member.uid}>
            {memberName(member)}
          </option>
        ))}
      </SelectField>
      <SelectField
        size="small"
        label={t('rates.project')}
        value={projectId}
        onChange={(event) => setProjectId(event.target.value)}
        disabled={disabled || pending}
      >
        <option value="">{t('rates.chooseProject')}</option>
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </SelectField>
      <TextField
        size="small"
        label={t('rates.hourlyRate')}
        value={rate}
        onChange={(event) => setRate(event.target.value)}
        disabled={disabled || pending}
        slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 13 } }}
      />
      <Button variant="outlined" type="submit" disabled={disabled || pending}>
        {t('rates.addMemberProject')}
      </Button>
    </Box>
  )
}

type Mode = 'reapply' | 'rate' | 'discount'

function firstOfLastMonth(): { startDay: string; endDay: string } {
  const today = new Date()
  return {
    startDay: localDayString(new Date(today.getFullYear(), today.getMonth() - 1, 1)),
    endDay: localDayString(new Date(today.getFullYear(), today.getMonth(), 0)),
  }
}

/** Changes the stored amounts of past entries: reapply current rates, set a one-off rate, or give a discount. */
function RecalculateSection({
  workspaceId,
  catalog,
  members,
  disabled,
}: {
  workspaceId: string
  catalog: Catalog
  members: WorkspaceMember[]
  disabled: boolean
}) {
  const { t } = useTranslation()
  const language = useAppLanguage()
  const [range, setRange] = useState(firstOfLastMonth)
  const [clientId, setClientId] = useState('')
  const [projectId, setProjectId] = useState('')
  const [userId, setUserId] = useState('')
  const [mode, setMode] = useState<Mode>('reapply')
  const [value, setValue] = useState('')
  const [preview, setPreview] = useState<{ key: string; result: RecalculationResult } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const key = [range.startDay, range.endDay, clientId, projectId, userId, mode, value].join('|')
  const currentPreview = preview?.key === key ? preview.result : null
  const projects = catalog.projects.filter((project) => !clientId || project.clientId === clientId)

  function request(apply: boolean) {
    const base = {
      workspaceId,
      startDay: range.startDay,
      endDay: range.endDay,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      userId: userId || null,
      clientId: clientId || null,
      projectId: projectId || null,
      apply,
    }
    if (mode === 'reapply') return { ...base, mode }
    if (mode === 'rate') {
      const rate = parseRateInput(value)
      return rate === null ? null : { ...base, mode, hourlyRateMinor: rate }
    }
    const percent = Number(value)
    return Number.isInteger(percent) && percent >= 1 && percent <= 100 ? { ...base, mode, percent } : null
  }

  async function run(apply: boolean) {
    setError('')
    setNotice('')
    if (!range.startDay || !range.endDay || range.startDay > range.endDay) {
      setError(t('reports.invalidRange'))
      return
    }
    const payload = request(apply)
    if (!payload) {
      setError(mode === 'rate' ? t('rates.errors.rate') : t('rates.errors.percent'))
      return
    }
    setPending(true)
    try {
      const result = await recalculateEntryRates(payload)
      if (apply) {
        setPreview(null)
        setNotice(t('rates.recalculate.applied', { count: result.changedCount }))
      } else setPreview({ key, result })
    } catch (runError) {
      setError(readableError(runError))
    } finally {
      setPending(false)
    }
  }

  const totals = (list: RecalculationResult['before']) =>
    list.length === 0
      ? t('rates.recalculate.noAmount')
      : list.map((total) => formatMoney(total.amountMinor, total.currency, language)).join(' · ')

  return (
    <SectionCard labelledBy="rates-recalculate-heading">
      <SectionHeading
        id="rates-recalculate-heading"
        kicker={t('rates.recalculate.kicker')}
        title={t('rates.recalculate.title')}
        description={t('rates.recalculate.description')}
      />
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && (
        <FormMessage severity="success" testId="rates-recalculate-notice">
          {notice}
        </FormMessage>
      )}
      <Box sx={{ display: 'grid', gap: 1.5, mt: 2.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' } }}>
        <TextField
          label={t('reports.filters.from')}
          type="date"
          value={range.startDay}
          onChange={(event) => setRange((current) => ({ ...current, startDay: event.target.value }))}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'data-testid': 'rates-recalculate-from' } }}
        />
        <TextField
          label={t('reports.filters.through')}
          type="date"
          value={range.endDay}
          onChange={(event) => setRange((current) => ({ ...current, endDay: event.target.value }))}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'data-testid': 'rates-recalculate-through' } }}
        />
        <SelectField
          label={t('reports.filters.client')}
          value={clientId}
          onChange={(event) => {
            setClientId(event.target.value)
            setProjectId('')
          }}
        >
          <option value="">{t('reports.filters.allClients')}</option>
          {catalog.clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('reports.filters.project')}
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        >
          <option value="">{t('reports.filters.allProjects')}</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('reports.filters.member')}
          value={userId}
          onChange={(event) => setUserId(event.target.value)}
        >
          <option value="">{t('reports.filters.everyone')}</option>
          {members.map((member) => (
            <option key={member.uid} value={member.uid}>
              {memberName(member)}
            </option>
          ))}
        </SelectField>
      </Box>
      <ToggleButtonGroup
        aria-label={t('rates.recalculate.mode')}
        exclusive
        size="small"
        color="primary"
        value={mode}
        onChange={(_, next: Mode | null) => {
          if (next) {
            setMode(next)
            setValue('')
          }
        }}
        sx={{ mt: 2, flexWrap: 'wrap' }}
      >
        <ToggleButton value="reapply">{t('rates.recalculate.reapply')}</ToggleButton>
        <ToggleButton value="rate">{t('rates.recalculate.setRate')}</ToggleButton>
        <ToggleButton value="discount">{t('rates.recalculate.discount')}</ToggleButton>
      </ToggleButtonGroup>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
        {t(`rates.recalculate.${mode}Help`)}
      </Typography>
      {mode !== 'reapply' && (
        <TextField
          label={mode === 'rate' ? t('rates.hourlyRate') : t('rates.recalculate.percent')}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          sx={{ mt: 2, width: 200, display: 'flex' }}
          slotProps={{ htmlInput: { inputMode: mode === 'rate' ? 'decimal' : 'numeric', maxLength: 13 } }}
        />
      )}
      <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
        <Button
          variant="outlined"
          onClick={() => void run(false)}
          disabled={disabled || pending}
          data-testid="rates-recalculate-preview"
        >
          {t('rates.recalculate.preview')}
        </Button>
        <Button
          variant="contained"
          onClick={() => void run(true)}
          disabled={disabled || pending || !currentPreview || currentPreview.changedCount === 0}
          data-testid="rates-recalculate-apply"
        >
          {t('rates.recalculate.apply')}
        </Button>
      </Stack>
      {currentPreview && (
        <Box role="status" sx={{ mt: 2, display: 'grid', gap: 0.5 }}>
          <Typography variant="body2">
            {t('rates.recalculate.summary', {
              count: currentPreview.entryCount,
              changed: currentPreview.changedCount,
              skipped: currentPreview.skippedCount,
            })}
          </Typography>
          <Typography variant="body2">
            {t('rates.recalculate.before', { amount: totals(currentPreview.before) })}
          </Typography>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {t('rates.recalculate.after', { amount: totals(currentPreview.after) })}
          </Typography>
        </Box>
      )}
    </SectionCard>
  )
}
