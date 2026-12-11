// Automated accessibility scan: runs axe (WCAG 2.2 A and AA) on every main view, dialog and drawer, in a light and
// a dark palette. Known, tracked violations are listed in ./axe.ts. See "Accessibility checks" in CONTRIBUTING.md.
import type { Locator, Page } from '@playwright/test'
import type { WorkspaceView } from '../../src/lib/workspaceViews.ts'
import type { PaletteId } from '../../src/palettes.ts'
import { expectNoAxeViolations } from './axe'
import { expect, navigateTo, reseedEmulators, setProfilePalette, signInAs, test } from './fixtures'

// Contrast differs per palette, so scan one light and one dark one. The unit contrast tests cover the others.
const PALETTES: PaletteId[] = ['forest', 'forest-night']

// Every view the owner can open; the owner sees all of them, including the team and admin views.
const OWNER_VIEWS: WorkspaceView[] = [
  'timesheet',
  'dashboard',
  'reports',
  'my-budgets',
  'team-budgets',
  'budgets',
  'time-off',
  'time-off-approvals',
  'team-time-off',
  'catalog',
  'members',
  'settings',
]

test.beforeAll(reseedEmulators)

// Each scan takes a second or two, and some tests run a dozen of them.
test.describe.configure({ timeout: 120_000 })

/** Waits until the open view has its h1 and nothing is still loading. */
async function waitForView(page: Page): Promise<void> {
  await expect(page.getByTestId('main').locator('h1')).toBeVisible()
  await expect(page.getByRole('progressbar')).toHaveCount(0)
}

/** A dialog or drawer must be named, in whatever language the app is in; axe checks the rest. */
async function expectNamedDialog(dialog: Locator): Promise<void> {
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleName(/\S/)
}

test('the sign-in and sign-up screens', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('demo-account-use').first()).toBeVisible()
  await expectNoAxeViolations(page, 'sign-in screen')

  await page.getByTestId('auth-show-sign-up').click()
  await expect(page.getByTestId('auth-name')).toBeVisible()
  await expectNoAxeViolations(page, 'sign-up screen')
})

test('the onboarding screen and the setup wizard', async ({ page }) => {
  // A new account has no workspace, so it lands on onboarding; creating one opens the setup wizard.
  await page.goto('/')
  await page.getByTestId('auth-show-sign-up').click()
  await page.getByTestId('auth-name').fill('Axe Tester')
  await page.getByTestId('auth-email').fill(`axe-${Date.now()}@example.test`)
  await page.getByTestId('auth-password').fill(`e2e-${Date.now()}`)
  await page.getByTestId('auth-submit').click()

  await expect(page.getByTestId('onboarding-heading')).toBeVisible()
  await expectNoAxeViolations(page, 'onboarding screen')

  await page.getByTestId('onboarding-workspace-name').fill('Axe Studio')
  await page.getByTestId('onboarding-submit').click()
  await waitForView(page)
  await expectNoAxeViolations(page, 'setup wizard')
})

for (const palette of PALETTES) {
  test.describe(`in the ${palette} palette`, () => {
    test.beforeEach(async ({ page }) => {
      await setProfilePalette('owner', palette)
      await signInAs(page, 'owner')
    })

    test('every main view', async ({ page }) => {
      for (const view of OWNER_VIEWS) {
        await test.step(view, async () => {
          await navigateTo(page, view)
          await waitForView(page)
          // These buttons are disabled while data loads; scanning mid-transition would catch their faded colour.
          if (view === 'team-budgets') await expect(page.getByTestId('team-budgets-refresh')).toBeEnabled()
          if (view === 'reports') await expect(page.getByTestId('reports-export-pdf')).toBeEnabled()
          if (view === 'time-off') await expect(page.getByTestId('time-off-request')).toBeEnabled()
          await expectNoAxeViolations(page, `${view} (${palette})`)
        })
      }
    })

    test('every Settings tab', async ({ page }) => {
      await navigateTo(page, 'settings')
      const tabs = page.getByRole('tablist').getByRole('tab')
      for (const testId of await tabs.evaluateAll((all) => all.map((tab) => tab.dataset.testid ?? ''))) {
        await test.step(testId, async () => {
          await page.getByTestId(testId).click()
          await waitForView(page)
          // Disabled while leave types load; scanning mid-transition would catch its faded colour.
          if (testId === 'settings-tab-workspace') await expect(page.getByTestId('leave-types-add')).toBeEnabled()
          await expectNoAxeViolations(page, `${testId} (${palette})`)
        })
      }
    })

    test('the Timesheet with a running timer', async ({ page }) => {
      const timer = page.getByTestId('timer')
      await timer.getByTestId('timer-description').fill('Axe scan')
      await timer.getByTestId('timer-start').click()
      await expect(timer.getByTestId('timer-stop')).toBeVisible()
      await waitForView(page)
      await expectNoAxeViolations(page, `Timesheet with a running timer (${palette})`)

      await timer.getByTestId('timer-stop').click()
      await expect(timer.getByTestId('timer-start')).toBeVisible()
    })

    test('the dialogs and drawers', async ({ page }) => {
      await test.step('entry editor', async () => {
        await page.getByTestId('entries-add-time').hover()
        await page.getByTestId('entries-add-manual').click()
        const editor = page.getByTestId('entry-editor')
        await expectNamedDialog(editor)
        await expectNoAxeViolations(page, `entry editor (${palette})`)
        await page.keyboard.press('Escape')
        await expect(editor).toHaveCount(0)
      })

      await test.step('catalog editor', async () => {
        await navigateTo(page, 'catalog')
        await waitForView(page)
        await page.getByTestId('catalog-add').click()
        const editor = page.getByTestId('catalog-editor')
        await expect(editor).toHaveAttribute('data-mode', 'new')
        await expectNamedDialog(editor)
        await expectNoAxeViolations(page, `catalog editor (${palette})`)
        await page.keyboard.press('Escape')
        await expect(editor).toHaveCount(0)
      })

      await test.step('budget editor', async () => {
        await navigateTo(page, 'budgets')
        await waitForView(page)
        await page.getByTestId('budgets-new').click()
        const editor = page.getByTestId('budget-editor')
        await expectNamedDialog(editor)
        await expectNoAxeViolations(page, `budget editor (${palette})`)
        await page.keyboard.press('Escape')
        await expect(editor).toHaveCount(0)
      })

      await test.step('leave request', async () => {
        await navigateTo(page, 'time-off')
        await waitForView(page)
        await page.getByTestId('time-off-request').click()
        const dialog = page.getByTestId('leave-request')
        await expectNamedDialog(dialog)
        await expectNoAxeViolations(page, `leave request (${palette})`)
        await page.keyboard.press('Escape')
        await expect(dialog).toHaveCount(0)
      })
    })
  })
}

test('the small-screen layout and navigation drawer @mobile', async ({ page }) => {
  await signInAs(page, 'member')
  await waitForView(page)
  await expectNoAxeViolations(page, 'Timesheet')

  const openNavigation = page.getByTestId('nav-open')
  // The drawer exists only on small screens; on desktop this test checks the Timesheet alone.
  if (await openNavigation.isVisible()) {
    await expect(openNavigation).toHaveAccessibleName(/\S/)
    await openNavigation.click()
    await expectNamedDialog(page.getByTestId('nav-drawer'))
    await expectNoAxeViolations(page, 'navigation drawer')
  }
})
