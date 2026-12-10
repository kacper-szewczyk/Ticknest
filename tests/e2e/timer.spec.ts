import type { Page } from '@playwright/test'
import { expect, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

test.beforeEach(async ({ page }) => {
  await signInAs(page, 'member')
})

/** Expands every collapsed day in the Timesheet, so all of this week's entries are on screen. */
async function expandAllDays(page: Page): Promise<void> {
  const expandAll = page.getByTestId('entries-expand-all')
  const collapseAll = page.getByTestId('entries-collapse-all')
  // Wait for the week's entries to load: the toggle only appears once a day has entries.
  await expect(expandAll.or(collapseAll)).toBeVisible()
  if (await expandAll.isVisible()) await expandAll.click()
  await expect(collapseAll).toBeVisible()
}

async function startAndStopTimer(page: Page, description: string): Promise<void> {
  const timer = page.getByTestId('timer')
  await timer.getByTestId('timer-description').fill(description)
  await timer.getByTestId('timer-start').click()

  await expect(timer.getByTestId('timer-running-description')).toHaveValue(description)
  await timer.getByTestId('timer-stop').click()
  await expect(timer.getByTestId('timer-start')).toBeVisible()
}

test('starting and stopping a timer adds the entry to the Timesheet', async ({ page }) => {
  const description = `E2E timer ${Date.now()}`

  await startAndStopTimer(page, description)
  await expandAllDays(page)

  await expect(page.getByTestId('entry-description').filter({ hasText: description })).toBeVisible()
})

test('a timer without a description is saved as an untitled entry', async ({ page }) => {
  await startAndStopTimer(page, '')
  await expandAllDays(page)

  // Every seeded entry has a description, so this is the one just stopped.
  await expect(page.getByTestId('entry-untitled')).toHaveCount(1)
})
