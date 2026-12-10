// The default build, where VITE_FEATURE_INVOICING_ENABLED is off; invoicing-on.spec.ts covers the flag turned on.
import { expect, navigateTo, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

test('with invoicing off, clients have no billing details or notes', async ({ page, consoleErrors }) => {
  await signInAs(page, 'owner')
  await navigateTo(page, 'catalog')
  const client = page.getByTestId('catalog-row').filter({ hasText: 'Bluefin Logistics' })
  await expect(client).toBeVisible()
  await expect(page.getByTestId('invoice-missing')).toHaveCount(0)

  await client.getByTestId('catalog-row-open').click()
  const drawer = page.getByTestId('catalog-editor')
  await expect(drawer.getByTestId('catalog-editor-name')).toHaveValue('Bluefin Logistics')
  await expect(drawer.getByTestId('client-billing')).toHaveCount(0)
  await expect(drawer.getByTestId('billing-add')).toHaveCount(0)

  expect(consoleErrors).toEqual([])
})
