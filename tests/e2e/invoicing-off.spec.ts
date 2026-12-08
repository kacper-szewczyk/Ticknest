// The default build, where VITE_FEATURE_INVOICING_ENABLED is off; invoicing-on.spec.ts covers the flag turned on.
import { expect, navigateTo, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

test('with invoicing off, clients have no billing details or notes', async ({ page, consoleErrors }) => {
  await signInAs(page, 'owner')
  await navigateTo(page, 'Clients & projects')
  await expect(page.getByRole('listitem').filter({ hasText: 'Bluefin Logistics' })).toBeVisible()
  await expect(page.getByText(/Automatic invoices need/)).toHaveCount(0)

  await page.getByRole('button', { name: /^Edit client Bluefin Logistics/ }).click()
  const drawer = page.getByRole('dialog', { name: 'Edit client' })
  await expect(drawer.getByRole('textbox', { name: /Name/ })).toHaveValue('Bluefin Logistics')
  await expect(drawer.getByText('Billing details')).toHaveCount(0)
  await expect(drawer.getByRole('button', { name: 'Add billing details' })).toHaveCount(0)

  expect(consoleErrors).toEqual([])
})
