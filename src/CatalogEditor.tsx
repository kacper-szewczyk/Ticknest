import { useState, type FormEvent } from 'react'
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Drawer from '@mui/material/Drawer'
import FormControlLabel from '@mui/material/FormControlLabel'
import IconButton from '@mui/material/IconButton'
import Stack from '@mui/material/Stack'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { ClientBillingFields } from './ClientBillingFields'
import { saveCatalogRecord, type Catalog, type CatalogInput } from './lib/catalog'
import { useTranslation } from './i18n'
import { groupProjectsByClient, selectableRecords, type CatalogKind, type CatalogRecord } from './lib/catalogList'
import {
  billingDraftFrom,
  billingFromDraft,
  emptyBillingDraft,
  missingInvoiceFieldsForDraft,
  validateBillingDraft,
  type BillingDraft,
  type BillingErrors,
  type PersonBillingDetails,
} from './lib/clientBilling'
import { readableError } from './lib/errors'
import { ESTIMATE_HOURS, formatHoursInput, parseHoursInput } from './lib/hours'
import { DEFAULT_PROJECT_COLOR } from './lib/projectColors'
import { testIdProps } from './lib/testIds'
import { ProjectColorField } from './ProjectColorField'
import { FormMessage } from './ui'

type ClientOption = { id: string; label: string }

type ProjectOption = { id: string; label: string; color: string; group: string }
// Typing in the project picker also finds projects by their client's name.
const filterProjectOptions = createFilterOptions<ProjectOption>({
  stringify: (option) => `${option.label} ${option.group}`,
})

/** Active projects (plus the one the task already has) grouped by client in the time-entry picker's order. */
function projectOptionsFor(
  catalog: Catalog,
  currentId: string,
  labels: { noClient: string; archivedSuffix: string },
): ProjectOption[] {
  const projects = selectableRecords(catalog.projects, currentId, labels.archivedSuffix)
  return groupProjectsByClient(projects, catalog.clients).flatMap((group) => {
    const name = group.clientId ? group.name : labels.noClient
    return group.projects.map((project) => ({
      id: project.id,
      label: project.label,
      color: project.color,
      group: group.clientArchived ? `${name} ${labels.archivedSuffix}` : name,
    }))
  })
}

type Draft = {
  name: string
  clientId: string
  projectId: string
  description: string
  color: string
  estimate: string
  billable: boolean
  /** A client's billing details, or null for none. Used only with the `invoicing` feature. */
  billing: BillingDraft | null
}
type Field = 'name' | 'projectId' | 'estimate'
type FieldErrors = Partial<Record<Field, string>>

function initialDraft(
  kind: CatalogKind,
  catalog: Catalog,
  record: CatalogRecord | undefined,
  defaultProjectId: string,
  personBilling: ReadonlyMap<string, PersonBillingDetails> | undefined,
): Draft {
  const draft: Draft = {
    name: record?.name ?? '',
    clientId: '',
    projectId: record ? '' : defaultProjectId,
    description: '',
    color: DEFAULT_PROJECT_COLOR,
    estimate: '',
    billable: false,
    billing: null,
  }
  if (!record) return draft
  if (kind === 'projects') {
    const project = catalog.projects.find((item) => item.id === record.id)
    return {
      ...draft,
      clientId: project?.clientId ?? '',
      description: project?.description ?? '',
      color: project?.color ?? DEFAULT_PROJECT_COLOR,
      estimate: formatHoursInput(project?.estimateMinutes ?? 0),
    }
  }
  if (kind === 'tasks') {
    const task = catalog.tasks.find((item) => item.id === record.id)
    return {
      ...draft,
      projectId: task?.projectId ?? '',
      estimate: formatHoursInput(task?.estimateMinutes ?? 0),
      billable: task?.billable ?? false,
    }
  }
  if (kind === 'clients') {
    const client = catalog.clients.find((item) => item.id === record.id)
    if (client?.billing) {
      return { ...draft, billing: billingDraftFrom(client.billing, personBilling?.get(record.id)) }
    }
  }
  return draft
}

/** Reads the estimate in hours as whole minutes: null when blank or zero, undefined when it isn't hours. */
function parseEstimate(text: string): number | null | undefined {
  const minutes = parseHoursInput(text, ESTIMATE_HOURS)
  if (minutes === null) return undefined
  return minutes === 0 ? null : minutes
}

/**
 * The create and edit form for one client, project, or task, in a side drawer so the list stays in place. Pass
 * `record` to edit it, or `defaultProjectId` to start a new task in that project; the parent remounts this component
 * for each opening, so the form starts from that record. Pass `personBilling` (the `invoicing` feature) to show a
 * client's billing details.
 */
export function CatalogEditor({
  open,
  kind,
  record,
  defaultProjectId = '',
  workspaceId,
  catalog,
  personBilling,
  onClose,
  onSaved,
}: {
  open: boolean
  kind: CatalogKind
  record?: CatalogRecord
  defaultProjectId?: string
  workspaceId: string
  catalog: Catalog
  /** Private persons' billing details by client ID; undefined when the `invoicing` feature is off. */
  personBilling?: ReadonlyMap<string, PersonBillingDetails>
  onClose: () => void
  onSaved: (message: string) => void
}) {
  const { t } = useTranslation()
  const [initial] = useState(() => initialDraft(kind, catalog, record, defaultProjectId, personBilling))
  const [draft, setDraft] = useState(initial)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [billingErrors, setBillingErrors] = useState<BillingErrors>({})
  const showsBilling = kind === 'clients' && personBilling !== undefined
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  const dirty = JSON.stringify(draft) !== JSON.stringify(initial)
  const archivedSuffix = t('catalog.archivedSuffix')
  const noClient: ClientOption = { id: '', label: t('catalog.noClient') }
  const clientOptions: ClientOption[] = [
    noClient,
    ...selectableRecords(catalog.clients, initial.clientId, archivedSuffix),
  ]
  const client = clientOptions.find((option) => option.id === draft.clientId) ?? noClient
  const projectOptions =
    kind === 'tasks' ? projectOptionsFor(catalog, initial.projectId, { noClient: noClient.label, archivedSuffix }) : []
  const project = projectOptions.find((option) => option.id === draft.projectId) ?? null
  const headingId = 'catalog-editor-heading'

  function update(changes: Partial<Draft>, ...cleared: Field[]) {
    setDraft((current) => ({ ...current, ...changes }))
    if (cleared.some((field) => fieldErrors[field])) {
      setFieldErrors((current) => ({ ...current, ...Object.fromEntries(cleared.map((field) => [field, undefined])) }))
    }
  }

  function updateBilling(changes: Partial<BillingDraft>, ...cleared: (keyof BillingErrors)[]) {
    setDraft((current) => (current.billing ? { ...current, billing: { ...current.billing, ...changes } } : current))
    if (cleared.some((field) => billingErrors[field])) {
      setBillingErrors((current) => ({ ...current, ...Object.fromEntries(cleared.map((field) => [field, undefined])) }))
    }
  }

  function requestClose() {
    if (pending) return
    if (dirty && !window.confirm(t(`catalog.kinds.${kind}.discard`))) return
    onClose()
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    const estimateMinutes = kind === 'clients' ? null : parseEstimate(draft.estimate)
    const errors: FieldErrors = {}
    if (!draft.name.trim()) errors.name = t(`catalog.kinds.${kind}.nameRequired`)
    if (kind === 'tasks' && !draft.projectId) errors.projectId = t('catalog.editor.projectRequired')
    if (estimateMinutes === undefined) errors.estimate = t('catalog.editor.estimateInvalid')
    setFieldErrors(errors)
    const billingIssues = showsBilling && draft.billing ? validateBillingDraft(draft.billing) : {}
    setBillingErrors(billingIssues)
    if (Object.keys(errors).length > 0 || Object.keys(billingIssues).length > 0) return

    const input: CatalogInput = {
      name: draft.name,
      clientId: draft.clientId,
      projectId: draft.projectId,
      description: draft.description,
      color: draft.color,
      estimateMinutes,
      billable: draft.billable,
      ...(showsBilling ? { billing: draft.billing ? billingFromDraft(draft.billing) : null } : {}),
    }
    setPending(true)
    try {
      await saveCatalogRecord(workspaceId, kind, input, record)
      onSaved(record ? t(`catalog.kinds.${kind}.updated`) : t(`catalog.kinds.${kind}.added`))
    } catch (issue) {
      setError(readableError(issue))
      setPending(false)
    }
  }

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={requestClose}
      slotProps={{
        paper: {
          ...testIdProps('catalog-editor', { 'data-kind': kind, 'data-mode': record ? 'edit' : 'new' }),
          'aria-labelledby': headingId,
          sx: { width: { xs: '100%', sm: 460 } },
        },
      }}
    >
      <Box
        component="form"
        noValidate
        onSubmit={(event: FormEvent) => void submit(event)}
        aria-busy={pending}
        sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}
      >
        <Stack
          direction="row"
          sx={{
            alignItems: 'flex-start',
            gap: 1,
            px: { xs: 2, sm: 3 },
            pt: 2.5,
            pb: 2,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="h3" id={headingId} sx={{ overflowWrap: 'anywhere' }}>
              {record ? t(`catalog.kinds.${kind}.edit`) : t(`catalog.kinds.${kind}.new`)}
            </Typography>
            {record?.archived && (
              <Typography variant="caption" color="text.secondary">
                {t(`catalog.kinds.${kind}.archivedNote`)}
              </Typography>
            )}
          </Box>
          <IconButton aria-label={t('catalog.editor.close')} onClick={requestClose} sx={{ mt: -0.5 }}>
            ×
          </IconButton>
        </Stack>

        <Box
          sx={{
            flex: 1,
            overflowY: 'auto',
            display: 'grid',
            alignContent: 'start',
            gap: 2.5,
            px: { xs: 2, sm: 3 },
            py: 2.5,
          }}
        >
          {error && <FormMessage severity="error">{error}</FormMessage>}
          <TextField
            label={t('catalog.editor.name')}
            value={draft.name}
            onChange={(event) => update({ name: event.target.value }, 'name')}
            required
            autoFocus
            error={!!fieldErrors.name}
            helperText={fieldErrors.name}
            slotProps={{ htmlInput: { maxLength: 120, 'data-testid': 'catalog-editor-name' } }}
          />
          {kind === 'projects' && (
            <>
              <Autocomplete<ClientOption, false, true>
                options={clientOptions}
                value={client}
                onChange={(_, option) => update({ clientId: option.id })}
                getOptionLabel={(option) => option.label}
                isOptionEqualToValue={(option, current) => option.id === current.id}
                disableClearable
                autoHighlight
                noOptionsText={t('catalog.editor.noMatchingClients')}
                renderInput={(params) => <TextField {...params} label={t('catalog.editor.client')} />}
              />
              <TextField
                label={t('catalog.editor.description')}
                value={draft.description}
                onChange={(event) => update({ description: event.target.value })}
                multiline
                minRows={2}
                maxRows={6}
                slotProps={{ htmlInput: { maxLength: 1000 } }}
              />
              <ProjectColorField value={draft.color} onChange={(color) => update({ color })} />
            </>
          )}
          {kind === 'tasks' && (
            <Autocomplete<ProjectOption>
              options={projectOptions}
              value={project}
              onChange={(_, option) => update({ projectId: option?.id ?? '' }, 'projectId')}
              groupBy={(option) => option.group}
              getOptionLabel={(option) => option.label}
              isOptionEqualToValue={(option, current) => option.id === current.id}
              filterOptions={filterProjectOptions}
              autoHighlight
              noOptionsText={t('catalog.editor.noMatchingProjects')}
              renderOption={({ key, ...props }, option) => (
                <Box component="li" key={key} {...props} sx={{ gap: 1.25 }}>
                  <ColorDot color={option.color} />
                  {option.label}
                </Box>
              )}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t('catalog.editor.project')}
                  required
                  error={!!fieldErrors.projectId}
                  helperText={fieldErrors.projectId}
                  slotProps={{
                    ...params.slotProps,
                    input: {
                      ...params.slotProps.input,
                      startAdornment: project ? (
                        <Box component="span" sx={{ display: 'flex', pl: 0.75 }}>
                          <ColorDot color={project.color} />
                        </Box>
                      ) : undefined,
                    },
                  }}
                />
              )}
            />
          )}
          {kind !== 'clients' && (
            <TextField
              label={t('catalog.editor.estimate')}
              value={draft.estimate}
              onChange={(event) => update({ estimate: event.target.value }, 'estimate')}
              onBlur={() => {
                const minutes = parseHoursInput(draft.estimate, ESTIMATE_HOURS)
                if (minutes !== null) setDraft((current) => ({ ...current, estimate: formatHoursInput(minutes) }))
              }}
              placeholder="0:00"
              error={!!fieldErrors.estimate}
              helperText={fieldErrors.estimate ?? t('catalog.editor.estimateHelp')}
              slotProps={{ htmlInput: { inputMode: 'decimal' }, inputLabel: { shrink: true } }}
              sx={{ maxWidth: 220 }}
            />
          )}
          {kind === 'tasks' && (
            <FormControlLabel
              control={
                <Switch checked={draft.billable} onChange={(event) => update({ billable: event.target.checked })} />
              }
              label={t('common.billable')}
              sx={{ justifySelf: 'start' }}
            />
          )}
          {showsBilling && (
            <ClientBillingFields
              draft={draft.billing}
              errors={billingErrors}
              clientName={draft.name}
              missing={missingInvoiceFieldsForDraft(draft.billing)}
              onAdd={() => update({ billing: emptyBillingDraft() })}
              onRemove={() => {
                update({ billing: null })
                setBillingErrors({})
              }}
              onChange={updateBilling}
            />
          )}
        </Box>

        <Stack
          direction="row"
          spacing={1.25}
          sx={{ justifyContent: 'flex-end', px: { xs: 2, sm: 3 }, py: 2, borderTop: 1, borderColor: 'divider' }}
        >
          <Button onClick={requestClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="contained" type="submit" disabled={pending} data-testid="catalog-editor-save">
            {pending ? t('common.saving') : record ? t('catalog.editor.saveChanges') : t(`catalog.kinds.${kind}.add`)}
          </Button>
        </Stack>
      </Box>
    </Drawer>
  )
}

function ColorDot({ color }: { color: string }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{ width: 10, height: 10, flexShrink: 0, borderRadius: '50%', bgcolor: color }}
    />
  )
}
