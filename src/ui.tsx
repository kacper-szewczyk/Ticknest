import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import TextField, { type TextFieldProps } from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import type { SxProps, Theme } from '@mui/material/styles'
import { keyframes } from '@emotion/react'
import type { ReactNode } from 'react'
import { useTranslation } from './i18n'

export function SectionCard({
  labelledBy,
  testId,
  sx,
  children,
}: {
  labelledBy: string
  /** Names the section for the e2e tests. */
  testId?: string
  sx?: SxProps<Theme>
  children: ReactNode
}) {
  return (
    <Paper
      component="section"
      variant="outlined"
      aria-labelledby={labelledBy}
      data-testid={testId}
      sx={[
        { maxWidth: 750, mx: 'auto', mt: 2.25, p: { xs: 2.25, sm: 4 }, borderRadius: '18px', minWidth: 0 },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Paper>
  )
}

export function SectionHeading({
  id,
  kicker,
  title,
  description,
  action,
  level = 2,
}: {
  id: string
  kicker: string
  title: string
  description?: ReactNode
  action?: ReactNode
  /** 1 for the view's own title (one per view, focused after navigating); 2 for further sections. */
  level?: 1 | 2
}) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      sx={{ alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between', gap: 2 }}
    >
      <div>
        <Typography variant="overline" component="p" sx={{ display: 'block' }}>
          {kicker}
        </Typography>
        <Typography variant="h2" component={level === 1 ? 'h1' : 'h2'} id={id}>
          {title}
        </Typography>
        {description && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
            {description}
          </Typography>
        )}
      </div>
      {action}
    </Stack>
  )
}

/** `testId` names the message for the e2e tests; it defaults to `message-error` or `message-success`. */
export function FormMessage({
  severity,
  testId,
  children,
}: {
  severity: 'error' | 'success'
  testId?: string
  children: ReactNode
}) {
  return (
    <Alert
      severity={severity}
      role={severity === 'error' ? 'alert' : 'status'}
      data-testid={testId ?? `message-${severity}`}
      sx={{ my: 1.5 }}
    >
      {children}
    </Alert>
  )
}

// Native selects keep form validation and mobile pickers; the label always floats because "" is a real option.
export function SelectField({ slotProps, ...props }: TextFieldProps) {
  return (
    <TextField select {...props} slotProps={{ ...slotProps, select: { native: true }, inputLabel: { shrink: true } }} />
  )
}

export function ListRow({ children, testId, sx }: { children: ReactNode; testId?: string; sx?: SxProps<Theme> }) {
  return (
    <Box
      component="article"
      data-testid={testId}
      sx={[
        {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          py: 1.5,
          borderBottom: 1,
          borderColor: 'divider',
          minWidth: 0,
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {children}
    </Box>
  )
}

export function BillableChip() {
  const { t } = useTranslation()
  return <Chip label={t('common.billable')} color="success" variant="outlined" />
}

// Marks an entry whose timer ran past midnight and was stopped at the end of the day it started.
export function AutoStoppedChip() {
  const { t } = useTranslation()
  return <Chip label={t('common.autoStopped')} color="info" variant="outlined" title={t('common.autoStoppedTitle')} />
}

// Marks an invoiced entry in reports (the invoicing feature), or one edited after it was invoiced.
export function InvoicedChip({ number, changed }: { number: string | null; changed: boolean }) {
  const { t } = useTranslation()
  return (
    <Chip
      size="small"
      variant="outlined"
      color={changed ? 'warning' : 'default'}
      label={changed ? t('invoices.reportChip.changed') : t('invoices.reportChip.invoiced')}
      title={number ? t('invoices.reportChip.title', { number }) : undefined}
    />
  )
}

// Hides content visually while keeping it available to screen readers.
const visuallyHiddenSx = {
  position: 'absolute',
  // Strings, not numbers: in MUI `sx`, `width: 1` means 100%, not 1px.
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
} as const

/**
 * A short, visually hidden status message for screen readers. Keep it rendered (even when empty) so changes to it
 * are announced, and never put a value that ticks, such as a running duration, inside it.
 */
export function LiveStatus({ children }: { children: ReactNode }) {
  return (
    <Box role="status" sx={visuallyHiddenSx}>
      {children}
    </Box>
  )
}

export function EmptyText({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body2" color="text.secondary" sx={{ py: 1.5 }}>
      {children}
    </Typography>
  )
}

const stopwatchSweep = keyframes`to { transform: rotate(360deg); }`

// Tickness's loading indicator: a stopwatch whose hand sweeps the dial (frozen by the global reduced-motion rule).
export function StopwatchLoader({ size = 28 }: { size?: number }) {
  return (
    <Box
      component="svg"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      sx={{
        width: size,
        height: size,
        stroke: (theme) => theme.palette.primary.main,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        strokeWidth: 2,
        '& .stopwatch-hand': {
          transformBox: 'view-box',
          transformOrigin: '12px 14px',
          animation: `${stopwatchSweep} 1.2s linear infinite`,
        },
      }}
    >
      <path d="M10 2h4M12 2v3M18.5 6.5l1.5-1.5" />
      <circle cx="12" cy="14" r="8" />
      <path className="stopwatch-hand" d="M12 14V9" />
      <circle cx="12" cy="14" r="0.5" />
    </Box>
  )
}

export function LoadingState({ label, sx }: { label: string; sx?: SxProps<Theme> }) {
  return (
    <Stack
      role="status"
      spacing={2}
      sx={[{ alignItems: 'center', color: 'text.secondary' }, ...(Array.isArray(sx) ? sx : [sx])]}
    >
      <StopwatchLoader />
      <Typography variant="body2">{label}</Typography>
    </Stack>
  )
}
