import type { WorkspaceView } from '../../src/lib/workspaceViews.ts'
import { expect, navigateTo, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

// The views in a member's sidebar.
const VIEWS: WorkspaceView[] = ['timesheet', 'dashboard', 'reports', 'my-budgets', 'settings']

test('every navigation item renders without console errors @mobile', async ({ page, consoleErrors }) => {
  await signInAs(page, 'member')

  for (const view of VIEWS) {
    await test.step(view, async () => {
      await navigateTo(page, view)
      await expect(page.getByTestId('main').locator('h1')).toBeVisible()
      await expect(page.getByRole('progressbar')).toHaveCount(0)
    })
  }

  expect(consoleErrors).toEqual([])
})

test('each view leads with one focused h1 and has its own title @mobile', async ({ page }) => {
  await signInAs(page, 'member')
  const titles = new Set<string>()

  for (const view of VIEWS) {
    await test.step(view, async () => {
      await navigateTo(page, view)
      const main = page.getByTestId('main')
      const h1 = main.locator('h1')
      await expect(h1).toHaveCount(1)
      await expect(h1).toBeFocused()
      // The h1 is the first heading in <main>.
      await expect(main.getByRole('heading').first()).toHaveJSProperty('tagName', 'H1')
      // "<view> · <workspace> · Tickness", whatever the language.
      await expect(page).toHaveTitle(/^[^·]+ · .+ · Tickness$/)
      titles.add(await page.title())
    })
  }

  expect(titles.size).toBe(VIEWS.length)
})

test('the skip link is the first tab stop and moves focus into main', async ({ page }) => {
  await signInAs(page, 'member')
  await page.reload()
  await expect(page.getByTestId('timer')).toBeVisible()

  await page.keyboard.press('Tab')
  const skipLink = page.getByTestId('skip-link')
  await expect(skipLink).toBeFocused()
  await expect(skipLink).toBeInViewport()
  await expect(skipLink).toHaveAccessibleName(/\S/)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('main')).toBeFocused()
})
