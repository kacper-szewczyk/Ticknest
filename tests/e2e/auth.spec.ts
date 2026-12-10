import { demoAccount, expect, reseedEmulators, signInAs, signOut, test } from './fixtures'

test.beforeAll(reseedEmulators)

test('a demo member signs in, sees the workspace, and signs out @mobile', async ({ page }) => {
  await signInAs(page, 'member')

  await expect(page.getByTestId('main')).toHaveAttribute('data-view', 'timesheet')
  await expect(page.getByText(demoAccount('member').email)).toBeAttached()

  await signOut(page)

  await expect(page.getByTestId('demo-account-use').first()).toBeVisible()
  await expect(page.getByTestId('timer')).toHaveCount(0)
})
