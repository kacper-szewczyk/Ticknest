// Runs only in the `invoicing` project, against a build with VITE_FEATURE_INVOICING_ENABLED=true (playwright.config.ts).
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
