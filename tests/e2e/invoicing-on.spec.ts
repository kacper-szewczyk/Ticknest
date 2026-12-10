// Runs only in the `invoicing` project, against a build with VITE_FEATURE_INVOICING_ENABLED=true (playwright.config.ts).
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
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

const clientRow = (page: Page, name: string) => page.getByTestId('catalog-row').filter({ hasText: name })

/** What a client's automatic invoices still need, as field codes: `billingDetails`, `name`, `taxId`, … */
const missingFor = (scope: Page | Locator) => scope.getByTestId('invoice-missing')

async function openClient(page: Page, name: string) {
  await clientRow(page, name).getByTestId('catalog-row-open').click()
  const drawer = page.getByTestId('catalog-editor')
  await expect(drawer).toHaveAttribute('data-mode', 'edit')
  return drawer
}

async function addBillingDetails(page: Page, name: string) {
  const drawer = await openClient(page, name)
  await drawer.getByTestId('billing-add').click()
  return drawer
}

test('a manager adds company billing details and the missing-data note clears', async ({ page, consoleErrors }) => {
  await signInAs(page, 'manager')
  await navigateTo(page, 'catalog')
  await expect(missingFor(clientRow(page, 'Bluefin Logistics'))).toHaveAttribute('data-missing', 'billingDetails')

  const drawer = await addBillingDetails(page, 'Bluefin Logistics')
  await expect(missingFor(drawer)).toHaveAttribute('data-missing', 'taxId address')
  await drawer.getByTestId('billing-tax-id').fill('526-025-02-75')
  await drawer.getByTestId('billing-street').fill('Prosta 1')
  await drawer.getByTestId('billing-postcode').fill('00-001')
  await drawer.getByTestId('billing-city').fill('Warszawa')
  await drawer.getByTestId('catalog-editor-save').click()
  // A wrong NIP check digit.
  await expect(drawer.getByTestId('billing-tax-id')).toHaveAttribute('aria-invalid', 'true')

  await drawer.getByTestId('billing-tax-id').fill('526-025-02-74')
  await drawer.getByTestId('catalog-editor-save').click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByTestId('catalog-notice')).toBeVisible()
  await expect(missingFor(clientRow(page, 'Bluefin Logistics'))).toHaveCount(0)

  // Company details are public records, so members can read them.
  const path = await findDocumentPath('clients', 'Bluefin Logistics')
  const { status, fields } = await readDocumentAs(await idTokenFor('member'), path)
  expect(status).toBe(200)
  expect(JSON.stringify(fields)).toContain('"5260250274"')

  expect(consoleErrors).toEqual([])
})

test('a manager saves a private person, whose details members cannot read', async ({ page, consoleErrors }) => {
  await signInAs(page, 'manager')
  await navigateTo(page, 'catalog')

  const drawer = await addBillingDetails(page, 'Maple Health Clinic')
  await drawer.getByTestId('billing-buyer-person').click()
  await drawer.getByTestId('billing-firstName').fill('Anna')
  await drawer.getByTestId('billing-street').fill('Hauptstraße 5')
  await drawer.getByTestId('billing-postcode').fill('10115')
  await drawer.getByTestId('billing-city').fill('Berlin')
  await drawer.getByTestId('billing-country').selectOption('DE')
  await drawer.getByTestId('catalog-editor-save').click()
  await expect(drawer).toHaveCount(0)
  await expect(page.getByTestId('catalog-notice')).toBeVisible()
  await expect(missingFor(clientRow(page, 'Maple Health Clinic'))).toHaveAttribute('data-missing', 'name')

  // The details load back from the owner- and manager-only document.
  const again = await openClient(page, 'Maple Health Clinic')
  await expect(again.getByTestId('billing-firstName')).toHaveValue('Anna')
  await expect(again.getByTestId('billing-city')).toHaveValue('Berlin')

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
    await navigateTo(page, 'rates')
    await page.getByTestId('rates-default-currency').selectOption('PLN')
    await page.getByTestId('rates-default-rate').fill('150')
    await page.getByTestId('rates-save-defaults').click()
    await expect(page.getByTestId('rates-defaults-notice')).toBeVisible()
    await page.getByTestId('rates-recalculate-from').fill(startDay)
    await page.getByTestId('rates-recalculate-through').fill(endDay)
    await page.getByTestId('rates-recalculate-preview').click()
    await page.getByTestId('rates-recalculate-apply').click()
    await expect(page.getByTestId('rates-recalculate-notice')).toBeVisible()
  })

  await navigateTo(page, 'reports')
  await page.getByTestId('reports-from').fill(startDay)
  await page.getByTestId('reports-through').fill(endDay)
  await page.getByTestId('reports-client').selectOption({ label: 'Harbor Coffee Co.' })

  await test.step('the detailed CSV has the rate, amount and currency', async () => {
    const { text } = await downloadedText(page, () => page.getByTestId('reports-export-csv').click())
    const [header, ...rows] = text.split('\r\n')
    // The ten report columns, then the hourly rate, amount and currency; the names are translated.
    expect(header!.split(',')).toHaveLength(13)
    expect(rows.some((row) => /,150\.00,\d+\.\d{2},PLN$/.test(row))).toBe(true)
  })

  await test.step('the billable summary lists one line per project with a total', async () => {
    const summaryButton = page.getByTestId('reports-billable-summary')
    await expect(summaryButton).toBeEnabled()
    await summaryButton.click()
    const { name, text } = await downloadedText(page, () =>
      page.getByTestId('reports-billable-summary-project').click(),
    )
    expect(name).toBe(`tickness-billable-summary-harbor-coffee-co-${startDay}-to-${endDay}.csv`)
    // Label, value rows first (their labels are translated), then the line table and a total row per currency.
    const rows = text.split('\r\n')
    expect(rows[0]).toMatch(/^[^,]+,Harbor Coffee Co\.$/)
    expect(rows.some((row) => row.endsWith(`,${startDay} – ${endDay}`))).toBe(true)
    const lines = rows.filter((row) => /^(Website redesign|Loyalty app),/.test(row))
    expect(lines.length).toBeGreaterThan(0)
    // The table's header row comes just before the first line.
    expect(rows[rows.indexOf(lines[0]!) - 1]!.split(',')).toHaveLength(5)
    for (const line of lines) expect(line).toMatch(/^(Website redesign|Loyalty app),\d+\.\d{2},150\.00,PLN,\d+\.\d{2}$/)
    const amount = (row: string) => Math.round(Number(row.split(',').at(-1)) * 100)
    // The total row leaves the rate empty.
    const totals = rows.filter((row) => /^[^,]+,\d+\.\d{2},,PLN,\d+\.\d{2}$/.test(row))
    expect(totals).toHaveLength(1)
    expect(amount(totals[0]!)).toBe(lines.reduce((sum, line) => sum + amount(line), 0))
    await expect(page.getByTestId('reports-notice')).toBeVisible()
  })

  expect(consoleErrors).toEqual([])
})
