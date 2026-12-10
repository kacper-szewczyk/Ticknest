import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import type { DemoAccountRole } from '../../functions/src/demo/accounts.ts'
import { expect, navigateTo, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

// A manager's PDF lists everyone's entries, a member's only their own; both must download.
const ROLES: DemoAccountRole[] = ['manager', 'member']

for (const role of ROLES) {
  test(`a ${role} exports the report as a PDF`, async ({ page, consoleErrors }) => {
    await signInAs(page, role)
    await navigateTo(page, 'reports')

    // The button stays disabled until the summary has every matching entry.
    const exportPdf = page.getByTestId('reports-export-pdf')
    await expect(exportPdf).toBeEnabled()

    const startDay = await page.getByTestId('reports-from').inputValue()
    const endDay = await page.getByTestId('reports-through').inputValue()

    const downloadEvent = page.waitForEvent('download')
    await exportPdf.click()
    const download = await downloadEvent

    expect(download.suggestedFilename()).toBe(`tickness-report-${startDay}-to-${endDay}.pdf`)
    const contents = await readFile(await download.path())
    expect(contents.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    await expect(page.getByTestId('reports-notice')).toBeVisible()

    expect(consoleErrors).toEqual([])
  })
}

/** A calendar day (`YYYY-MM-DD`) in the demo accounts' time zone, `offset` days from today. */
function warsawDay(offset: number): string {
  const date = new Date(Date.now() + offset * 24 * 60 * 60 * 1000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(date)
}

/** A total tile above the summary: `entries` or `total`. */
function total(page: Page, id: 'entries' | 'total') {
  return page.getByTestId(`reports-total-${id}`)
}

test('a member filters the report by date range and exports it as CSV', async ({ page, consoleErrors }) => {
  // Chromium has the save-file picker, which Playwright cannot drive; without it the app downloads a Blob.
  await page.addInitScript(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
  })
  await signInAs(page, 'member')
  await navigateTo(page, 'reports')

  await test.step('a range before the demo data has no entries', async () => {
    await page.getByTestId('reports-from').fill('2001-01-01')
    await page.getByTestId('reports-through').fill('2001-01-31')
    await expect(total(page, 'entries')).toHaveText('0')
    await expect(total(page, 'total')).toHaveText('00:00:00')
  })

  const startDay = warsawDay(-13)
  const endDay = warsawDay(0)

  await test.step('the last two weeks have entries and totals', async () => {
    await page.getByTestId('reports-from').fill(startDay)
    await page.getByTestId('reports-through').fill(endDay)
    await expect(total(page, 'entries')).toHaveText(/^[1-9]\d*$/)
    await expect(total(page, 'total')).not.toHaveText('00:00:00')
  })

  await test.step('Export CSV downloads the filtered range', async () => {
    const downloadEvent = page.waitForEvent('download')
    await page.getByTestId('reports-export-csv').click()
    const download = await downloadEvent

    expect(download.suggestedFilename()).toBe(`tickness-report-${startDay}-to-${endDay}.csv`)
    const [header, ...rows] = (await readFile(await download.path(), 'utf8')).replace(/^﻿/, '').split('\r\n')
    // Date, user, description, client, project, task, start, end, duration, billable; the names are translated.
    expect(header!.split(',')).toHaveLength(10)
    expect(header).toContain('(Europe/Warsaw)')
    const entries = rows.filter(Boolean)
    expect(entries.length).toBeGreaterThan(0)
    expect(entries[0]).toMatch(new RegExp(`^${startDay.slice(0, 4)}-\\d{2}-\\d{2},`))
    await expect(page.getByTestId('reports-notice')).toBeVisible()
  })

  expect(consoleErrors).toEqual([])
})
