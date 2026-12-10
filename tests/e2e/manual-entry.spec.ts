import type { Page } from '@playwright/test'
import { expect, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

/** The Timesheet row of the entry with `description`. */
function entryRow(page: Page, description: string) {
  return page.getByTestId('entry-row').filter({
    has: page.getByTestId('entry-description').getByText(description, { exact: true }),
  })
}

test('a member adds, edits, and deletes a manual entry in the Timesheet', async ({ page, consoleErrors }) => {
  const stamp = Date.now()
  const added = `E2E manual ${stamp}`
  const edited = `E2E manual edited ${stamp}`
  const notice = page.getByTestId('entries-notice')

  await signInAs(page, 'member')
  await expect(page.getByTestId('main')).toHaveAttribute('data-view', 'timesheet')

  await test.step('add', async () => {
    await page.getByTestId('entries-add-time').hover()
    await page.getByTestId('entries-add-manual').click()

    const editor = page.getByTestId('entry-editor')
    await editor.getByTestId('entry-editor-description').fill(added)
    await editor.getByTestId('entry-editor-start').fill('06:00')
    await editor.getByTestId('entry-editor-end').fill('06:30')
    await editor.getByTestId('entry-editor-save').click()

    await expect(editor).toHaveCount(0)
    await expect(notice).toBeVisible()
    await expect(entryRow(page, added).getByTestId('entry-duration')).toHaveText('00:30:00')
  })

  await test.step('edit', async () => {
    // The notice stays on screen, so a new one shows as a change of text.
    const addedNotice = (await notice.textContent()) ?? ''
    await entryRow(page, added).getByTestId('entry-edit').click()

    const editor = page.getByTestId('entry-editor')
    await expect(editor.getByTestId('entry-editor-description')).toHaveValue(added)
    await editor.getByTestId('entry-editor-description').fill(edited)
    await editor.getByTestId('entry-editor-end').fill('07:15')
    await editor.getByTestId('entry-editor-save').click()

    await expect(editor).toHaveCount(0)
    await expect(notice).not.toHaveText(addedNotice)
    await expect(entryRow(page, added)).toHaveCount(0)
    await expect(entryRow(page, edited).getByTestId('entry-duration')).toHaveText('01:15:00')
  })

  await test.step('delete', async () => {
    const editedNotice = (await notice.textContent()) ?? ''
    page.once('dialog', (dialog) => void dialog.accept())
    await entryRow(page, edited).getByTestId('entry-delete').click()

    await expect(notice).not.toHaveText(editedNotice)
    await expect(entryRow(page, edited)).toHaveCount(0)
  })

  expect(consoleErrors).toEqual([])
})
