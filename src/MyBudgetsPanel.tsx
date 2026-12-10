import { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { BudgetProgressCard } from './BudgetProgressCard'
import { Trans, useAppLanguage, useTranslation } from './i18n'
import { BUDGETS_NAMESPACE } from './i18n/budgetsNamespace'
import { type Budget, subscribeToBudgets } from './lib/budgets'
import { budgetInstantRange, calculateBudgetProgress, progressTimeZone, zonedDayString } from './lib/budgetProgress'
import { readableError } from './lib/errors'
import type { LeaveRequest } from './lib/leave'
import { approvedLeaveDays } from './lib/leaveCalendar'
import { budgetGroupRange, budgetGroupSchedule, formatBudgetDay, memberBudgetGroups } from './lib/memberBudgets'
import { type TimeEntry, subscribeToCompletedEntriesOverlapping } from './lib/timeEntries'
import { subscribeToLeaveRequests } from './lib/timeOff'
import { EmptyText, FormMessage, ListRow, LoadingState, SectionCard, SectionHeading } from './ui'

// "Today" moves on at midnight in the member's timezone, so the panel re-reads the clock every minute.
const CLOCK_TICK_MS = 60_000

// Members follow their own budgets: today's target, the running balance, and a week-by-week breakdown.
export function MyBudgetsPanel({
  workspaceId,
  userId,
  memberTimeZone,
  weekStartsOn,
  timeOffEnabled,
  onManageBudgets,
}: {
  workspaceId: string
  userId: string
  memberTimeZone: string | undefined
  weekStartsOn: number
  // With time off on, approved leave lowers the targets of the days it covers.
  timeOffEnabled: boolean
  // Given to owners and managers, who can open the Budgets page to set budgets up.
  onManageBudgets?: () => void
}) {
  const { t } = useTranslation(BUDGETS_NAMESPACE)
  const language = useAppLanguage()
  const [budgets, setBudgets] = useState<Budget[] | undefined>()
  const [entries, setEntries] = useState<TimeEntry[] | undefined>()
  const [leave, setLeave] = useState<LeaveRequest[] | undefined>()
  const [error, setError] = useState('')
  const [now, setNow] = useState(() => new Date())
  const timeZone = progressTimeZone(memberTimeZone)
  const today = zonedDayString(now.getTime(), timeZone)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), CLOCK_TICK_MS)
    return () => window.clearInterval(timer)
  }, [])

  // The parent keys this panel by workspace, so switching workspaces starts with fresh state.
  useEffect(
    () => subscribeToBudgets(workspaceId, { userId }, setBudgets, (issue) => setError(readableError(issue))),
    [workspaceId, userId],
  )

  useEffect(() => {
    if (!timeOffEnabled) return
    return subscribeToLeaveRequests(workspaceId, { uid: userId, status: 'approved' }, setLeave, (issue) =>
      setError(readableError(issue)),
    )
  }, [workspaceId, userId, timeOffEnabled])

  const groups = memberBudgetGroups(budgets ?? [], today)
  const activeBudgets = groups.active.flat()
  const [rangeStart, rangeEnd] =
    activeBudgets.length > 0 ? budgetInstantRange(activeBudgets, timeZone).map((date) => date.getTime()) : [0, 0]

  // Live, so progress follows a stopped timer and saved, edited, or deleted entries.
  useEffect(() => {
    if (rangeEnd === 0) return
    return subscribeToCompletedEntriesOverlapping(
      workspaceId,
      userId,
      new Date(rangeStart),
      new Date(rangeEnd),
      setEntries,
      (issue) => setError(readableError(issue)),
    )
  }, [workspaceId, userId, rangeStart, rangeEnd])

  const leaveReady = !timeOffEnabled || leave !== undefined
  const leaveDays = approvedLeaveDays(timeOffEnabled ? (leave ?? []) : [], userId)
  const progress =
    entries && leaveReady
      ? groups.active.map((group) => calculateBudgetProgress(group, entries, timeZone, now, leaveDays))
      : []

  const hasActive = groups.active.length > 0
  const loading = budgets === undefined || (hasActive && (entries === undefined || !leaveReady))

  return (
    <SectionCard labelledBy="my-budgets-heading">
      <SectionHeading
        id="my-budgets-heading"
        level={1}
        kicker={t('mine.kicker')}
        title={t('mine.title')}
        action={
          onManageBudgets && (
            <Button variant="outlined" onClick={onManageBudgets}>
              {t('mine.manage')}
            </Button>
          )
        }
      />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.6 }}>
        {t('mine.intro', { timeZone: timeZone.replaceAll('_', ' ') })}
      </Typography>
      {error && <FormMessage severity="error">{error}</FormMessage>}

      {loading && !error ? (
        <LoadingState label={t('mine.loading')} sx={{ py: 6 }} />
      ) : !hasActive && groups.upcoming.length === 0 ? (
        <EmptyText>
          <Trans
            t={t}
            i18nKey="mine.empty"
            components={{
              link: onManageBudgets ? (
                <Link component="button" type="button" onClick={onManageBudgets} sx={{ verticalAlign: 'baseline' }} />
              ) : (
                <span />
              ),
            }}
          />
        </EmptyText>
      ) : (
        <>
          {groups.active.length > 0 && (
            <Box component="section" aria-labelledby="active-budgets-heading" sx={{ mt: 2.5 }}>
              <Typography variant="h3" id="active-budgets-heading">
                {t('mine.active')}
              </Typography>
              <Stack spacing={2} sx={{ mt: 1.5 }}>
                {groups.active.map((group, index) =>
                  progress[index] ? (
                    <BudgetProgressCard
                      key={`${group[0].target.type}:${group[0].target.id}`}
                      group={group}
                      progress={progress[index]}
                      today={today}
                      weekStartsOn={weekStartsOn}
                    />
                  ) : null,
                )}
              </Stack>
            </Box>
          )}
          {groups.upcoming.length > 0 && (
            <Box component="section" aria-labelledby="upcoming-budgets-heading" sx={{ mt: 3.5 }}>
              <Typography variant="h3" id="upcoming-budgets-heading">
                {t('mine.upcoming')}
              </Typography>
              {groups.upcoming.map((group) => {
                const nextStart = group
                  .map((budget) => budget.startDay)
                  .filter((day) => day > today)
                  .sort()[0]
                const [, endDay] = budgetGroupRange(group)
                return (
                  <ListRow
                    key={`${group[0].target.type}:${group[0].target.id}`}
                    sx={{ flexDirection: { xs: 'column', sm: 'row' }, alignItems: { xs: 'flex-start', sm: 'center' } }}
                  >
                    <Box sx={{ display: 'grid', gap: 0.5, minWidth: 0, overflowWrap: 'anywhere' }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {group[0].target.name}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatBudgetDay(nextStart, language)} – {formatBudgetDay(endDay, language)} ·{' '}
                        {budgetGroupSchedule(group)}
                      </Typography>
                    </Box>
                    <Chip
                      size="small"
                      variant="outlined"
                      label={t('mine.starts', { day: formatBudgetDay(nextStart, language) })}
                    />
                  </ListRow>
                )
              })}
            </Box>
          )}
        </>
      )}
    </SectionCard>
  )
}
