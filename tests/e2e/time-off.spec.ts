import type { Page } from '@playwright/test'
import { demoAccount, expect, navigateTo, reseedEmulators, signInAs, signOut, test } from './fixtures'

test.beforeAll(reseedEmulators)

function dayString(date: Date): string {
  return date.toISOString().slice(0, 10)
}

/**
 * Monday to Wednesday of a week in the current year, all in one month so the team calendar shows all three days:
 * two weeks ahead (one week ahead when those days would straddle a month boundary), or earlier in the year near
 * New Year.
 */
function leaveWeek(): { start: string; end: string } {
  const now = new Date()
  const year = now.getUTCFullYear()
  const monday = new Date(Date.UTC(year, now.getUTCMonth(), now.getUTCDate()))
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) + 14)
  const wednesdayOf = (day: Date) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 2))
  if (wednesdayOf(monday).getUTCMonth() !== monday.getUTCMonth()) monday.setUTCDate(monday.getUTCDate() - 7)
  if (monday.getUTCFullYear() !== year || monday.getUTCMonth() === 11) monday.setUTCDate(monday.getUTCDate() - 42)
  return { start: dayString(monday), end: dayString(wednesdayOf(monday)) }
}

async function switchAccount(page: Page): Promise<void> {
  await signOut(page)
  await expect(page.getByTestId('demo-account-use').first()).toBeVisible()
}

/** The holiday balance card's numbers, which it carries as data attributes. */
function holidayBalance(page: Page) {
  return page.locator('[data-testid="leave-balance"][data-type-id="holiday"]').getByTestId('leave-balance-summary')
}

/** Available and taken holiday days, read from the balance card once it has loaded. */
async function readHolidayBalance(page: Page): Promise<{ available: number; taken: number }> {
  const balance = holidayBalance(page)
  await expect(balance).toHaveAttribute('data-taken', /^[\d.]+$/)
  return {
    available: Number(await balance.getAttribute('data-available')),
    taken: Number(await balance.getAttribute('data-taken')),
  }
}

test('a member requests holiday, a manager approves it, and the balance goes down', async ({ page, consoleErrors }) => {
  const { start, end } = leaveWeek()
  const member = demoAccount('member')
  // The demo seed gives the member some leave already, so compare against what the balance starts at.
  let before = { available: 0, taken: 0 }

  await test.step('member sends a request', async () => {
    await signInAs(page, 'member')
    await navigateTo(page, 'time-off')
    before = await readHolidayBalance(page)
    await page.getByTestId('time-off-request').click()
    const dialog = page.getByTestId('leave-request')
    await dialog.getByTestId('leave-request-type').selectOption('holiday')
    await dialog.getByTestId('leave-request-start').fill(start)
    await dialog.getByTestId('leave-request-end').fill(end)
    const preview = dialog.getByTestId('leave-request-preview')
    await expect(preview).toHaveAttribute('data-days', '3')
    await expect(preview).toHaveAttribute('data-balance-after', String(before.available - 3))
    await dialog.getByTestId('leave-request-send').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('time-off-notice')).toBeVisible()
    await expect(holidayBalance(page)).toHaveAttribute('data-pending', '3')
    await switchAccount(page)
  })

  await test.step('manager sees it on the team calendar and approves it', async () => {
    await signInAs(page, 'manager')
    await navigateTo(page, 'team-time-off')
    // Other seeded members have pending requests too.
    const toApprove = page.getByTestId('team-time-off-pending')
    await expect(toApprove).toHaveAttribute('data-count', /^[1-9]\d*$/)

    // The calendar opens on the current month. Near New Year the leave is earlier in the year, so step back or
    // forward to the leave's month.
    const calendar = page.getByTestId('team-time-off-table')
    await expect(calendar).toBeVisible()
    const today = new Date()
    const monthsAway =
      (Number(start.slice(0, 4)) - today.getUTCFullYear()) * 12 + Number(start.slice(5, 7)) - 1 - today.getUTCMonth()
    const step = page.getByTestId(monthsAway < 0 ? 'step-previous' : 'step-next')
    for (let clicks = 0; clicks < Math.abs(monthsAway); clicks += 1) await step.click()
    await expect(calendar).toHaveAttribute('data-month', start.slice(0, 7))

    // The week can run into the next month, so count only its days in the month shown.
    const daysInMonth = [0, 1, 2].filter(
      (offset) =>
        new Date(Date.parse(`${start}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 7) ===
        start.slice(0, 7),
    ).length
    const memberRow = calendar.getByTestId('team-time-off-row').filter({ hasText: member.displayName })
    await expect(
      memberRow.locator('[data-testid="leave-cell"][data-type-id="holiday"][data-status="pending"]'),
    ).toHaveCount(daysInMonth)

    await toApprove.click()
    const row = page
      .getByTestId('leave-request-row')
      .filter({ hasText: member.displayName })
      .filter({ has: page.locator('[data-testid="leave-status"][data-status="pending"]') })
    await row.getByTestId('leave-approve').click()
    const dialog = page.getByTestId('leave-decision')
    await dialog.getByTestId('leave-decision-comment').fill('Enjoy!')
    await dialog.getByTestId('leave-decision-confirm').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByTestId('time-off-approvals-notice')).toContainText(member.displayName)
    await switchAccount(page)
  })

  await test.step('member sees the approved leave and the lower balance', async () => {
    await signInAs(page, 'member')
    await navigateTo(page, 'time-off')
    await expect(holidayBalance(page)).toHaveAttribute('data-available', String(before.available - 3))
    await expect(holidayBalance(page)).toHaveAttribute('data-taken', String(before.taken + 3))
    await expect(page.getByTestId('leave-decision-note').filter({ hasText: 'Enjoy!' })).toBeVisible()
  })

  expect(consoleErrors).toEqual([])
})
