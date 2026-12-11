import type { Locator } from '@playwright/test'
import { demoAccount, expect, openSettingsSection, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

const HEADER =
  'Project,Client,Description,Task,User,Group,Email,Tags,Billable,Start Date,Start Time,End Date,End Time,Duration (h),Duration (decimal)'

/** A small Clockify Detailed report: two members, someone outside the workspace, and a row with a bad date. */
function clockifyCsv(stamp: number): string {
  const owner = demoAccount('owner')
  const member = demoAccount('member')
  return [
    HEADER,
    `Imported ${stamp},Clockify Co,Kick-off,Planning,${owner.displayName},,${owner.email},,Yes,14/01/2020,09:00:00,14/01/2020,10:30:00,01:30:00,1.50`,
    `Imported ${stamp},Clockify Co,Build,,${member.displayName},,${member.email},,No,14/01/2020,13:00:00,14/01/2020,15:00:00,02:00:00,2.00`,
    `Imported ${stamp},Clockify Co,Review,,Someone Else,,someone@example.com,,No,15/01/2020,09:00:00,15/01/2020,10:00:00,01:00:00,1.00`,
    `Imported ${stamp},Clockify Co,Broken,,${member.displayName},,${member.email},,No,31/02/2020,09:00:00,31/02/2020,10:00:00,01:00:00,1.00`,
  ].join('\n')
}

/** A problem the import reports for line `line` of the file, by its reason code. */
function problem(panel: Locator, line: number, reason: string): Locator {
  return panel.locator(`[data-testid="import-problem"][data-line="${line}"][data-reason="${reason}"]`)
}

/** A number on its own in a sentence, such as the 2 in "2 entries ready", in any language. */
function count(value: number): RegExp {
  return new RegExp(`(^|\\D)${value}(\\D|$)`)
}

test('an owner previews and imports a Clockify export, and re-importing it adds nothing', async ({
  page,
  consoleErrors,
}) => {
  const stamp = Date.now()
  const file = { name: 'clockify.csv', mimeType: 'text/csv', buffer: Buffer.from(clockifyCsv(stamp)) }
  const member = demoAccount('member')

  await signInAs(page, 'owner')
  await openSettingsSection(page, 'import')
  const panel = page.getByTestId('clockify-import')

  await test.step('preview', async () => {
    await panel.getByTestId('import-file').setInputFiles(file)
    await expect(panel.getByTestId('import-date-format')).toHaveValue('dmy')
    await expect(panel.getByTestId('import-date-format')).toHaveAttribute('data-detected', 'true')
    // The row with an impossible date is reported as a problem, not counted for Alice.
    const matched = panel.getByTestId('import-user').filter({ hasText: member.email })
    await expect(matched).toHaveAttribute('data-matched', 'true')
    await expect(matched).toContainText(member.displayName)
    await expect(matched).toContainText(count(1))
    const outsider = panel.getByTestId('import-user').filter({ hasText: 'someone@example.com' })
    await expect(outsider).toHaveAttribute('data-matched', 'false')
    await expect(panel.getByTestId('import-new-clients')).toContainText('Clockify Co')
    await expect(panel.getByTestId('import-summary')).toContainText(count(2))
    await expect(panel.getByTestId('import-summary')).toContainText('03:30:00')
    await expect(problem(panel, 4, 'unknownUser')).toBeVisible()
    await expect(problem(panel, 5, 'invalidDate')).toBeVisible()
  })

  await test.step('assign non-members to me', async () => {
    await panel.getByTestId('import-unknown-assign').check()
    await expect(panel.getByTestId('import-summary')).toContainText(count(3))
    await expect(panel.getByTestId('import-summary')).toContainText('04:30:00')
  })

  await test.step('import', async () => {
    await panel.getByTestId('import-start').click()
    await expect(panel.getByTestId('import-report')).toBeVisible()
    await expect(panel.getByTestId('import-report-imported')).toContainText(count(3))
    await expect(panel.getByTestId('import-report-imported')).toContainText('04:30:00')
    // One client, one project and one task.
    await expect(panel.getByTestId('import-report-created')).toHaveText(/^\D*1\D+1\D+1\D*$/)
  })

  await test.step('re-import skips everything', async () => {
    await panel.getByTestId('import-another').click()
    await panel.getByTestId('import-file').setInputFiles(file)
    await panel.getByTestId('import-unknown-assign').check()
    await panel.getByTestId('import-start').click()
    await expect(panel.getByTestId('import-report-imported')).toContainText(count(0))
    await expect(panel.getByTestId('import-report-imported')).toContainText('00:00:00')
    await expect(problem(panel, 2, 'overlapsExisting')).toBeVisible()
  })

  expect(consoleErrors).toEqual([])
})

test('members do not see the import', async ({ page, consoleErrors }) => {
  await signInAs(page, 'member')
  await openSettingsSection(page, 'workspace')
  await expect(page.getByTestId('workspace-settings')).toBeVisible()
  await expect(page.getByTestId('settings-tab-import')).toHaveCount(0)
  await expect(page.getByTestId('clockify-import')).toHaveCount(0)
  expect(consoleErrors).toEqual([])
})
