import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import { type FormEvent, useState } from 'react'
import { useTranslation } from './i18n'
import type { Catalog } from './lib/catalog'
import { localDateTimeValue } from './lib/dates'
import { readableError } from './lib/errors'
import { testIdProps } from './lib/testIds'
import { saveManualTimeEntry, type TimeEntry } from './lib/timeEntries'
import { type WorkDetails, workDetails } from './lib/workOptions'
import { BillableChip, FormMessage } from './ui'
import { useManualEntryFieldErrors } from './useManualEntryFieldErrors'
import { WorkPicker } from './WorkPicker'

export type EntryDraft = { description: string; start: Date; end: Date; work?: WorkDetails }

export function EntryEditor({
  workspaceId,
  catalog,
  entry,
  draft,
  day,
  onClose,
  onSaved,
}: {
  workspaceId: string
  catalog: Catalog
  entry?: TimeEntry
  /** Prefills a new entry, for example from a calendar event. Ignored when `entry` is given. */
  draft?: EntryDraft
  day: string
  onClose: () => void
  /** Called after a save with the day the entry was saved on, which the date field may have changed, and its work. */
  onSaved: (message: string, day: string, work: WorkDetails) => void
}) {
  const { t } = useTranslation()
  const [description, setDescription] = useState(entry?.description ?? draft?.description ?? '')
  const [work, setWork] = useState<WorkDetails>(() =>
    entry
      ? {
          clientId: entry.clientId ?? null,
          clientName: entry.clientName,
          projectId: entry.projectId ?? null,
          projectName: entry.projectName,
          taskId: entry.taskId ?? null,
          taskName: entry.taskName,
          billable: entry.billable,
        }
      : (draft?.work ?? workDetails(null)),
  )
  // An entry sits on one day: the start and end times share the date field.
  const initialStart = entry
    ? localDateTimeValue(entry.startAt.toDate())
    : draft
      ? localDateTimeValue(draft.start)
      : `${day}T09:00`
  const initialEnd = entry?.endAt
    ? localDateTimeValue(entry.endAt.toDate())
    : draft
      ? localDateTimeValue(draft.end)
      : `${day}T10:00`
  const [date, setDate] = useState(initialStart.slice(0, 10))
  const [startTime, setStartTime] = useState(initialStart.slice(11))
  const [endTime, setEndTime] = useState(initialEnd.slice(11))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const { fieldProps, showFieldError, clearFieldError, clearFieldErrors } = useManualEntryFieldErrors()

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    clearFieldErrors()
    try {
      await saveManualTimeEntry(
        workspaceId,
        {
          description,
          clientId: work.clientId,
          projectId: work.projectId,
          taskId: work.taskId,
          billable: work.billable,
          startAt: new Date(`${date}T${startTime}`),
          endAt: new Date(`${date}T${endTime}`),
        },
        entry?.id,
      )
      onSaved(entry ? t('entryEditor.updated') : t('entryEditor.added'), date, work)
    } catch (requestError) {
      if (!showFieldError(requestError)) setError(readableError(requestError))
      setPending(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      aria-labelledby="entry-editor-title"
      slotProps={{ paper: { ...testIdProps('entry-editor'), sx: { borderRadius: '16px' } } }}
    >
      <Box component="form" onSubmit={handleSubmit} aria-busy={pending}>
        <DialogTitle id="entry-editor-title" sx={{ fontWeight: 650 }}>
          {entry ? t('entryEditor.editTitle') : t('entryEditor.addTitle')}
        </DialogTitle>
        <DialogContent sx={{ display: 'grid', gap: 2, pt: '8px !important' }}>
          {error && <FormMessage severity="error">{error}</FormMessage>}
          <TextField
            label={t('entryEditor.description')}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value)
              clearFieldError('description')
            }}
            autoFocus
            {...fieldProps('description')}
            slotProps={{ htmlInput: { maxLength: 500, 'data-testid': 'entry-editor-description' } }}
          />
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '2fr 1fr 1fr' }, gap: 1.5 }}>
            <TextField
              label={t('entryEditor.date')}
              type="date"
              value={date}
              onChange={(event) => {
                setDate(event.target.value)
                clearFieldError('startAt')
                clearFieldError('endAt')
              }}
              required
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              label={t('entryEditor.start')}
              type="time"
              value={startTime}
              onChange={(event) => {
                setStartTime(event.target.value)
                clearFieldError('startAt')
                clearFieldError('endAt')
              }}
              required
              {...fieldProps('startAt')}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'data-testid': 'entry-editor-start' } }}
            />
            <TextField
              label={t('entryEditor.end')}
              type="time"
              value={endTime}
              onChange={(event) => {
                setEndTime(event.target.value)
                clearFieldError('endAt')
              }}
              required
              {...fieldProps('endAt')}
              slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'data-testid': 'entry-editor-end' } }}
            />
          </Box>
          <WorkPicker catalog={catalog} value={work} onChange={setWork} />
          {work.billable && (
            <Box>
              <BillableChip />
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={pending}>
            {t('common.cancel')}
          </Button>
          <Button variant="contained" type="submit" disabled={pending} data-testid="entry-editor-save">
            {pending ? t('common.saving') : entry ? t('entryEditor.saveChanges') : t('entryEditor.addEntry')}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  )
}
