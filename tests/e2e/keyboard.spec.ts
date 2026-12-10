// Keyboard-only smoke test: everything after signing in uses page.keyboard alone, no clicks or fills, to catch
// controls that cannot be reached or used without a mouse. See "Accessibility checks" in CONTRIBUTING.md.
import type { Locator, Page } from '@playwright/test'
import { expect, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

/**
 * Presses Tab until `target` has focus, and fails if it is not reached within `maxPresses`. A control reached by
 * keyboard must also have a name for screen readers, in whatever language the app is in.
 */
async function tabTo(page: Page, target: Locator, maxPresses = 60): Promise<void> {
  const isFocused = () => target.evaluate((element) => element === document.activeElement)
  for (let press = 0; press < maxPresses && !(await isFocused()); press += 1) await page.keyboard.press('Tab')
  await expect(target, `Not reachable with Tab in ${maxPresses} presses`).toBeFocused()
  await expect(target).toHaveAccessibleName(/\S/)
}

/** The Timesheet row of the entry with `description`. */
function entryRow(page: Page, description: string) {
  return page.getByTestId('entry-row').filter({
    has: page.getByTestId('entry-description').getByText(description, { exact: true }),
  })
}

test('a member starts and stops a timer and adds a manual entry with the keyboard only', async ({
  page,
  consoleErrors,
}) => {
  const stamp = Date.now()
  const timed = `E2E keyboard timer ${stamp}`
  const manual = `E2E keyboard manual ${stamp}`
  const timer = page.getByTestId('timer')

  await signInAs(page, 'member')
  // Start from the top of the page, as a keyboard user would after loading it.
  await page.reload()
  await expect(timer).toBeVisible()

  await test.step('start a timer', async () => {
    await tabTo(page, timer.getByTestId('timer-description'))
    await page.keyboard.type(timed)
    await page.keyboard.press('Enter')
    await expect(timer.getByTestId('timer-running-description')).toHaveValue(timed)
  })

  await test.step('stop it', async () => {
    await tabTo(page, timer.getByTestId('timer-stop'))
    await page.keyboard.press('Enter')
    await expect(timer.getByTestId('timer-start')).toBeVisible()
  })

  await test.step('add a manual entry', async () => {
    // "Add time" is a speed dial: focusing it opens its actions, and the arrow keys move between them.
    await tabTo(page, page.getByTestId('entries-add-time'))
    const addManual = page.getByTestId('entries-add-manual')
    await expect(addManual).toBeVisible()
    await page.keyboard.press('ArrowUp')
    await expect(addManual).toBeFocused()
    await expect(addManual).toHaveAccessibleName(/\S/)
    await page.keyboard.press('Enter')

    const editor = page.getByTestId('entry-editor')
    await expect(editor).toBeVisible()
    await tabTo(page, editor.getByTestId('entry-editor-description'), 10)
    await page.keyboard.type(manual)
    await tabTo(page, editor.getByTestId('entry-editor-start'), 10)
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('06:00')
    await tabTo(page, editor.getByTestId('entry-editor-end'), 10)
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('06:30')
    await tabTo(page, editor.getByTestId('entry-editor-save'), 20)
    await page.keyboard.press('Enter')

    await expect(editor).toHaveCount(0)
    await expect(page.getByTestId('entries-notice')).toBeVisible()
    await expect(entryRow(page, manual).getByTestId('entry-duration')).toHaveText('00:30:00')
  })

  expect(consoleErrors).toEqual([])
})
