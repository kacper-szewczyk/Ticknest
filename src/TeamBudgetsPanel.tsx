import { useEffect, useMemo, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Stack from '@mui/material/Stack'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { BudgetProgressCard } from './BudgetProgressCard'
import { useAppLanguage, useTranslation } from './i18n'
import { BUDGETS_NAMESPACE } from './i18n/budgetsNamespace'
import { type Budget, subscribeToBudgets } from './lib/budgets'
import { budgetTargetKey } from './lib/budgetForm'
import { type BudgetProgress, calculateBudgetProgress, progressTimeZone, zonedDayString } from './lib/budgetProgress'
import { localDayString } from './lib/dates'
import { readableError } from './lib/errors'
import type { LeaveRequest } from './lib/leave'
import { approvedLeaveDays } from './lib/leaveCalendar'
import { budgetGroupRange, formatBudgetBalance, formatBudgetDay, formatBudgetMinutes } from './lib/memberBudgets'
import {
  type TeamBudgetFilters,
  type TeamBudgetStatus,
  teamBudgetGroups,
  teamBudgetStatus,
  teamEntryRanges,
} from './lib/teamBudgets'
import { type TimeEntry, loadCompletedEntriesOverlapping } from './lib/timeEntries'
import { subscribeToLeaveRequests } from './lib/timeOff'
import { type WorkspaceMember, subscribeToWorkspaceMembers } from './lib/workspaces'
import { EmptyState, FormMessage, LoadingState, SectionCard, SectionHeading, SelectField } from './ui'

// A symbol next to each status keeps it readable without color.
const STATUS_STYLES: Record<
  TeamBudgetStatus,
  { symbol: string; labelKey: 'behind' | 'onTrack' | 'over'; color: string }
> = {
  behind: { symbol: '▼', labelKey: 'behind', color: 'error.main' },
  'on-track': { symbol: '✓', labelKey: 'onTrack', color: 'success.main' },
  over: { symbol: '▲', labelKey: 'over', color: 'success.main' },
}

// "Today" moves on at midnight in each member's timezone, so the panel re-reads the clock every minute.
const CLOCK_TICK_MS = 60_000

type Row = { key: string; group: Budget[]; progress: BudgetProgress; memberName: string; today: string }

/** Everyone and every target, in a window of today. */
function initialFilters(): TeamBudgetFilters {
  const today = localDayString(new Date())
  return { userId: '', targetKey: '', fromDay: today, toDay: today }
}

function groupKey(group: Budget[]): string {
  return `${group[0].userId}/${budgetTargetKey(group[0].target)}`
}

// Owners and managers follow every member's budgets. Entries are read once per member, bounded by the shown
// budgets' days, and refreshed on demand rather than kept live for the whole team.
export function TeamBudgetsPanel({
  workspaceId,
  weekStartsOn,
  timeOffEnabled,
  onManageBudgets,
}: {
  workspaceId: string
  weekStartsOn: number
  // With time off on, approved leave lowers the targets of the days it covers.
  timeOffEnabled: boolean
  // Opens the Budgets page, where budgets are created and edited.
  onManageBudgets: () => void
}) {
  const { t } = useTranslation(BUDGETS_NAMESPACE)
  const { t: tCommon } = useTranslation()
  const language = useAppLanguage()
  const [budgets, setBudgets] = useState<Budget[] | undefined>()
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [filters, setFilters] = useState<TeamBudgetFilters>(initialFilters)
  const [entries, setEntries] = useState<{ key: string; byUser: Map<string, TimeEntry[]> } | undefined>()
  const [leave, setLeave] = useState<LeaveRequest[] | undefined>()
  const [reloads, setReloads] = useState(0)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), CLOCK_TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  // The parent keys this panel by workspace, so switching workspaces starts with fresh state.
  useEffect(() => {
    const handleError = (issue: Error) => setError(readableError(issue))
    const stopBudgets = subscribeToBudgets(workspaceId, {}, setBudgets, handleError)
    const stopMembers = subscribeToWorkspaceMembers(workspaceId, setMembers, handleError)
    return () => {
      stopBudgets()
      stopMembers()
    }
  }, [workspaceId])

  // Approved leave is small next to time entries, so everyone's is followed live.
  useEffect(() => {
    if (!timeOffEnabled) return
    return subscribeToLeaveRequests(workspaceId, { status: 'approved' }, setLeave, (issue) =>
      setError(readableError(issue)),
    )
  }, [workspaceId, timeOffEnabled])

  const membersById = useMemo(() => new Map(members.map((member) => [member.uid, member])), [members])
  // Budget days follow the tracked member's timezone, as in their own view.
  const timeZoneFor = (userId: string) => progressTimeZone(membersById.get(userId)?.timezone)
  const memberNameFor = (budget: Budget) => {
    const member = membersById.get(budget.userId)
    const name = member?.displayName || member?.email || budget.userDisplayName
    return member?.status === 'removed' ? t('removedMember', { name }) : name
  }

  const groups = teamBudgetGroups(budgets ?? [], filters)
  const ranges = teamEntryRanges(groups, timeZoneFor)
  const rangesKey = `${reloads}|${[...ranges].map(([userId, [start, end]]) => `${userId}:${start}-${end}`).join(',')}`

  useEffect(() => {
    if (ranges.size === 0) return
    let cancelled = false
    const requests = [...ranges].map(async ([userId, [start, end]]) => {
      const loaded = await loadCompletedEntriesOverlapping(workspaceId, userId, new Date(start), new Date(end))
      return [userId, loaded] as const
    })
    Promise.all(requests)
      .then((loaded) => {
        if (!cancelled) setEntries({ key: rangesKey, byUser: new Map(loaded) })
      })
      .catch((issue: Error) => {
        if (!cancelled) setError(readableError(issue))
      })
    return () => {
      cancelled = true
    }
    // `rangesKey` captures `ranges` and the refresh counter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, rangesKey])

  const leaveReady = !timeOffEnabled || leave !== undefined
  const entriesReady = (ranges.size === 0 || entries?.key === rangesKey) && leaveReady
  const rows: Row[] =
    entries && entriesReady
      ? groups.map((group) => {
          const timeZone = timeZoneFor(group[0].userId)
          return {
            key: groupKey(group),
            group,
            progress: calculateBudgetProgress(
              group,
              entries.byUser.get(group[0].userId) ?? [],
              timeZone,
              now,
              approvedLeaveDays(timeOffEnabled ? (leave ?? []) : [], group[0].userId),
            ),
            memberName: memberNameFor(group[0]),
            today: zonedDayString(now.getTime(), timeZone),
          }
        })
      : []
  const selected = rows.find((row) => row.key === selectedKey)

  const memberOptions = new Map<string, string>()
  const targetOptions = new Map<string, string>()
  for (const budget of budgets ?? []) {
    if (budget.archived) continue
    memberOptions.set(budget.userId, memberNameFor(budget))
    targetOptions.set(
      budgetTargetKey(budget.target),
      budget.target.type === 'client'
        ? t('team.targetClient', { name: budget.target.name })
        : t('team.targetProject', { name: budget.target.name }),
    )
  }
  const byLabel = (a: [string, string], b: [string, string]) => a[1].localeCompare(b[1])

  const loading = budgets === undefined || (groups.length > 0 && !entriesReady)
  const windowInvalid = !!filters.fromDay && !!filters.toDay && filters.fromDay > filters.toDay

  return (
    <SectionCard labelledBy="team-budgets-heading" sx={{ maxWidth: 1120 }}>
      <SectionHeading
        id="team-budgets-heading"
        level={1}
        kicker={t('team.kicker')}
        title={t('team.title')}
        action={
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" onClick={onManageBudgets}>
              {t('team.manage')}
            </Button>
            <Button
              variant="outlined"
              onClick={() => setReloads((count) => count + 1)}
              disabled={loading}
              data-testid="team-budgets-refresh"
            >
              {t('team.refresh')}
            </Button>
          </Stack>
        }
      />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.6 }}>
        {t('team.intro')}
      </Typography>
      {error && <FormMessage severity="error">{error}</FormMessage>}

      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mt: 2.5 }}>
        <SelectField
          label={t('team.member')}
          value={filters.userId}
          onChange={(event) => setFilters({ ...filters, userId: event.target.value })}
          sx={{ minWidth: 180 }}
        >
          <option value="">{t('team.allMembers')}</option>
          {[...memberOptions].sort(byLabel).map(([userId, name]) => (
            <option key={userId} value={userId}>
              {name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('team.target')}
          value={filters.targetKey}
          onChange={(event) => setFilters({ ...filters, targetKey: event.target.value })}
          sx={{ minWidth: 200 }}
        >
          <option value="">{t('team.allTargets')}</option>
          {[...targetOptions].sort(byLabel).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t('team.activeFrom')}
          type="date"
          value={filters.fromDay}
          onChange={(event) => setFilters({ ...filters, fromDay: event.target.value })}
          slotProps={{ inputLabel: { shrink: true } }}
        />
        <TextField
          label={t('team.activeTo')}
          type="date"
          value={filters.toDay}
          onChange={(event) => setFilters({ ...filters, toDay: event.target.value })}
          error={windowInvalid}
          helperText={windowInvalid ? t('team.windowInvalid') : undefined}
          slotProps={{ inputLabel: { shrink: true } }}
        />
      </Stack>

      {loading && !error ? (
        <LoadingState label={t('team.loading')} sx={{ py: 6 }} />
      ) : groups.length === 0 ? (
        budgets && budgets.some((budget) => !budget.archived) ? (
          <EmptyState
            icon="search"
            testId="team-budgets-no-matches"
            title={t('team.noMatches')}
            action={
              <Button onClick={() => setFilters(initialFilters())} data-testid="team-budgets-clear-filters">
                {tCommon('common.clearFilters')}
              </Button>
            }
          />
        ) : (
          <EmptyState
            size="large"
            icon="teamBudgets"
            testId="team-budgets-empty"
            title={t('team.empty')}
            description={t('team.emptyHint')}
          />
        )
      ) : (
        <Box sx={{ overflowX: 'auto', mt: 2 }}>
          <Table size="small" sx={{ minWidth: { xs: 0, md: 900 }, '& td, & th': { borderColor: 'divider' } }}>
            <TableHead>
              <TableRow sx={{ '& th': { color: 'text.secondary', fontSize: 12, fontWeight: 650, py: 1.25 } }}>
                <TableCell>{t('team.member')}</TableCell>
                <TableCell>{t('team.target')}</TableCell>
                <TableCell sx={{ display: { xs: 'none', md: 'table-cell' } }}>{t('team.range')}</TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {t('team.targetColumn')}
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {t('team.expectedToDate')}
                </TableCell>
                <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                  {t('team.loggedToDate')}
                </TableCell>
                <TableCell align="right">{t('team.balance')}</TableCell>
                <TableCell>{t('team.status')}</TableCell>
                <TableCell>
                  <Box component="span" sx={visuallyHiddenSx}>
                    {t('team.actions')}
                  </Box>
                </TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => {
                const [startDay, endDay] = budgetGroupRange(row.group)
                const status = STATUS_STYLES[teamBudgetStatus(row.progress)]
                return (
                  <TableRow key={row.key} hover sx={{ '& td': { py: 1.25 } }}>
                    <TableCell sx={{ minWidth: 140, overflowWrap: 'break-word' }}>{row.memberName}</TableCell>
                    <TableCell sx={{ minWidth: 140, overflowWrap: 'break-word' }}>
                      {row.progress.target.name}
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {row.progress.target.type === 'client' ? t('client') : t('project')}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', md: 'table-cell' }, whiteSpace: 'nowrap' }}>
                      {formatBudgetDay(startDay, language)} – {formatBudgetDay(endDay, language)}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, ...numberSx }}>
                      {formatBudgetMinutes(row.progress.totalExpectedMinutes)}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, ...numberSx }}>
                      {formatBudgetMinutes(row.progress.expectedToDateMinutes)}
                    </TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, ...numberSx }}>
                      {formatBudgetMinutes(row.progress.actualToDateMinutes)}
                    </TableCell>
                    <TableCell align="right" sx={{ ...numberSx, fontWeight: 650 }}>
                      {formatBudgetBalance(row.progress.balanceMinutes)}
                    </TableCell>
                    <TableCell sx={{ color: status.color, fontWeight: 600, whiteSpace: 'nowrap' }}>
                      <span aria-hidden="true">{status.symbol}</span> {t(`team.${status.labelKey}`)}
                    </TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        onClick={() => setSelectedKey(row.key)}
                        aria-label={t('team.viewDays', {
                          member: row.memberName,
                          target: row.progress.target.name,
                        })}
                      >
                        {t('team.days')}
                      </Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </Box>
      )}

      {selected && (
        <Dialog open onClose={() => setSelectedKey(null)} fullWidth maxWidth="md" aria-labelledby="team-budget-title">
          <DialogTitle id="team-budget-title">{selected.memberName}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {t('team.timeZoneNote', {
                timeZone: timeZoneFor(selected.group[0].userId).replaceAll('_', ' '),
              })}
            </Typography>
            <BudgetProgressCard
              group={selected.group}
              progress={selected.progress}
              today={selected.today}
              weekStartsOn={weekStartsOn}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setSelectedKey(null)}>{t('team.close')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </SectionCard>
  )
}

const numberSx = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } as const

const visuallyHiddenSx = {
  position: 'absolute',
  width: 1,
  height: 1,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
} as const
