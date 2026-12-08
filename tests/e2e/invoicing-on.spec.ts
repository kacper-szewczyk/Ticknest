// Runs only in the `invoicing` project, against a build with VITE_FEATURE_INVOICING_ENABLED=true (playwright.config.ts).
import { readFile } from 'node:fs/promises'
import type { Page } from '@playwright/test'
import {
  expect,
  findDocumentPath,
  idTokenFor,
  navigateTo,
  readDocumentAs,
  reseedEmulators,
  signInAs,
  test,
} from './fixtures'

test.beforeEach(reseedEmulators)

function warsawDay(offset: number): string {
  const date = new Date(Date.now() + offset * 24 * 60 * 60 * 1000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(date)
}

async function downloadedText(page: Page, click: () => Promise<void>): Promise<{ name: string; text: string }> {
  const downloadEvent = page.waitForEvent('download')
  await click()
  const download = await downloadEvent
  const text = await readFile(await download.path(), 'utf8')
  return { name: download.suggestedFilename(), text: text.replace(/^\uFEFF/, '') }
}

const clientRow = (page: Page, name: string) => page.getByRole('listitem').filter({ hasText: name })

async function openClient(page: Page, name: string) {
  await page.getByRole('button', { name: new RegExp(`^Edit client ${name}`) }).click()
  const drawer = page.getByRole('dialog', { name: 'Edit client' })
  await drawer.getByRole('button', { name: 'Add billing details' }).click()
  return drawer
}

test('a manager adds company billing details and the missing-data note clears', async ({ page, consoleErrors }) => {
  await signInAs(page, 'manager')
  await navigateTo(page, 'Clients & projects')
  await expect(clientRow(page, 'Bluefin Logistics')).toContainText('Automatic invoices need: billing details')

  const drawer = await openClient(page, 'Bluefin Logistics')
  await expect(drawer.getByText('Automatic invoices need: tax ID, address')).toBeVisible()
  await drawer.getByRole('textbox', { name: 'Tax ID' }).fill('526-025-02-75')
  await drawer.getByRole('textbox', { name: 'Street and number' }).fill('Prosta 1')
  await drawer.getByRole('textbox', { name: 'Postcode' }).fill('00-001')
  await drawer.getByRole('textbox', { name: 'City' }).fill('Warszawa')
  await drawer.getByRole('button', { name: 'Save changes' }).click()
  await expect(drawer.getByText(/Enter a valid NIP/)).toBeVisible()

  await drawer.getByRole('textbox', { name: 'Tax ID' }).fill('526-025-02-74')
  await drawer.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Client updated.')).toBeVisible()
  await expect(clientRow(page, 'Bluefin Logistics')).not.toContainText('Automatic invoices need')

  // Company details are public records, so members can read them.
  const path = await findDocumentPath('clients', 'Bluefin Logistics')
  const { status, fields } = await readDocumentAs(await idTokenFor('member'), path)
  expect(status).toBe(200)
  expect(JSON.stringify(fields)).toContain('"5260250274"')

  expect(consoleErrors).toEqual([])
})

test('a manager saves a private person, whose details members cannot read', async ({ page, consoleErrors }) => {
  await signInAs(page, 'manager')
  await navigateTo(page, 'Clients & projects')

  const drawer = await openClient(page, 'Maple Health Clinic')
  await drawer.getByRole('button', { name: 'Private person' }).click()
  await drawer.getByRole('textbox', { name: 'First name' }).fill('Anna')
  await drawer.getByRole('textbox', { name: 'Street and number' }).fill('Hauptstraße 5')
  await drawer.getByRole('textbox', { name: 'Postcode' }).fill('10115')
  await drawer.getByRole('textbox', { name: 'City' }).fill('Berlin')
  await drawer.getByRole('combobox', { name: 'Country' }).selectOption('DE')
  await drawer.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText('Client updated.')).toBeVisible()
  await expect(clientRow(page, 'Maple Health Clinic')).toContainText('Automatic invoices need: first and last name')

  // The details load back from the owner- and manager-only document.
  await page.getByRole('button', { name: /^Edit client Maple Health Clinic/ }).click()
  const again = page.getByRole('dialog', { name: 'Edit client' })
  await expect(again.getByRole('textbox', { name: 'First name' })).toHaveValue('Anna')
  await expect(again.getByRole('textbox', { name: 'City' })).toHaveValue('Berlin')

  const clientPath = await findDocumentPath('clients', 'Maple Health Clinic')
  const personPath = clientPath.replace('/clients/', '/clientPersonBilling/')
  const member = await idTokenFor('member')
  const client = await readDocumentAs(member, clientPath)
  expect(client.status).toBe(200)
  // The client document a member can read holds only the buyer type, country and currency.
  const billing = (client.fields.billing as { mapValue: { fields: Record<string, unknown> } }).mapValue.fields
  expect(Object.keys(billing).sort()).toEqual(['buyerType', 'country', 'currency'])
  expect((await readDocumentAs(member, personPath)).status).toBe(403)
  expect((await readDocumentAs(await idTokenFor('owner'), personPath)).status).toBe(200)

  expect(consoleErrors).toEqual([])
})

test('an owner exports rates and amounts, and a billable summary per client', async ({ page, consoleErrors }) => {
  // Chromium has the save-file picker, which Playwright cannot drive; without it the app downloads a Blob.
  await page.addInitScript(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker
  })
  await signInAs(page, 'owner')
  const startDay = warsawDay(-13)
  const endDay = warsawDay(0)

  await test.step('a default rate is set and applied to the last two weeks', async () => {
    await navigateTo(page, 'Rates')
    await page.getByRole('combobox', { name: 'Default currency' }).selectOption('PLN')
    await page.getByRole('textbox', { name: 'Default hourly rate' }).fill('150')
    await page.getByRole('button', { name: 'Save defaults' }).click()
    // Saving remounts the form with the stored values, so wait for the currency warning to go instead of the notice.
    await expect(page.getByText('Choose a default currency above before setting rates.')).toBeHidden()
    await page.getByLabel('From').fill(startDay)
    await page.getByLabel('Through').fill(endDay)
    await page.getByRole('button', { name: 'Preview', exact: true }).click()
    await page.getByRole('button', { name: 'Apply', exact: true }).click()
    await expect(page.getByText(/^Updated [\d,]+ entr(y|ies)\.$/)).toBeVisible()
  })

  await navigateTo(page, 'Reports')
  await page.getByLabel('From').fill(startDay)
  await page.getByLabel('Through').fill(endDay)
  await page.getByRole('combobox', { name: 'Client' }).selectOption({ label: 'Harbor Coffee Co.' })

  await test.step('the detailed CSV has the rate, amount and currency', async () => {
    const { text } = await downloadedText(page, () => page.getByRole('button', { name: 'Export CSV' }).click())
    const [header, ...rows] = text.split('\r\n')
    expect(header).toMatch(/,Duration,Billable,Hourly rate,Amount,Currency$/)
    expect(rows.some((row) => /,Yes,150\.00,\d+\.\d{2},PLN$/.test(row))).toBe(true)
  })

  await test.step('the billable summary lists one line per project with a total', async () => {
    const summaryButton = page.getByRole('button', { name: 'Billable summary' })
    await expect(summaryButton).toBeEnabled()
    await summaryButton.click()
    const { name, text } = await downloadedText(page, () =>
      page.getByRole('menuitem', { name: 'One per project', exact: true }).click(),
    )
    expect(name).toBe(`tickness-billable-summary-harbor-coffee-co-${startDay}-to-${endDay}.csv`)
    const rows = text.split('\r\n')
    expect(rows[0]).toBe('Client,Harbor Coffee Co.')
    expect(rows).toContain(`Period,${startDay} – ${endDay}`)
    const headerIndex = rows.indexOf('Line,Hours,Hourly rate,Currency,Amount')
    expect(headerIndex).toBeGreaterThan(0)
    const lines = rows.slice(headerIndex + 1).filter((row) => row && !row.startsWith('Total,'))
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).toMatch(/^(Website redesign|Loyalty app),\d+\.\d{2},150\.00,PLN,\d+\.\d{2}$/)
    const amount = (row: string) => Math.round(Number(row.split(',').at(-1)) * 100)
    const total = rows.find((row) => row.startsWith('Total,'))!
    expect(total).toMatch(/^Total,\d+\.\d{2},,PLN,\d+\.\d{2}$/)
    expect(amount(total)).toBe(lines.reduce((sum, line) => sum + amount(line), 0))
    await expect(page.getByText(/^Downloaded the billable summary of [\d,]+ entr(y|ies)\./)).toBeVisible()
  })

  expect(consoleErrors).toEqual([])
})
