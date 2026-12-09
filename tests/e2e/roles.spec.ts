import type { Page } from '@playwright/test'
import type { DemoAccountRole } from '../../functions/src/demo/accounts.ts'
import type { WorkspaceView } from '../../src/lib/workspaceViews.ts'
import { expect, navigateTo, navItem, openNavigation, reseedEmulators, signInAs, test } from './fixtures'

test.beforeAll(reseedEmulators)

const EVERYONE: WorkspaceView[] = ['timesheet', 'dashboard', 'reports', 'my-budgets', 'settings']
const MANAGERS: WorkspaceView[] = ['team-budgets', 'budgets', 'catalog']
const OWNERS: WorkspaceView[] = ['members']

const ROLES: { role: DemoAccountRole; nav: WorkspaceView[]; seesTeam: boolean }[] = [
  { role: 'member', nav: EVERYONE, seesTeam: false },
  { role: 'manager', nav: [...EVERYONE, ...MANAGERS], seesTeam: true },
  { role: 'owner', nav: [...EVERYONE, ...MANAGERS, ...OWNERS], seesTeam: true },
]

const ALL_NAV = [...EVERYONE, ...MANAGERS, ...OWNERS]

async function expectNavItems(page: Page, views: WorkspaceView[]): Promise<void> {
  await openNavigation(page)
  for (const view of ALL_NAV) {
    await expect(navItem(page, view)).toHaveCount(views.includes(view) ? 1 : 0)
  }
}

for (const { role, nav, seesTeam } of ROLES) {
  test(`${role === 'owner' ? 'an' : 'a'} ${role} sees ${seesTeam ? 'the team views' : 'only their own data'}`, async ({
    page,
    consoleErrors,
  }) => {
    await signInAs(page, role)

    await test.step('sidebar', async () => {
      await expectNavItems(page, nav)
    })

    await test.step('dashboard', async () => {
      await navigateTo(page, 'dashboard')
      const teamTable = page.getByTestId('dashboard-team-table')
      const search = page.getByTestId('dashboard-member-search')
      if (seesTeam) {
        await expect(page.getByTestId('dashboard-team')).toBeVisible()
        await expect(teamTable).toBeVisible()
        await expect(search).toBeVisible()
      } else {
        await expect(page.getByTestId('dashboard-self')).toBeVisible()
        await expect(teamTable).toHaveCount(0)
        await expect(search).toHaveCount(0)
      }
    })

    await test.step('reports', async () => {
      await navigateTo(page, 'reports')
      await expect(page.getByTestId('reports-client')).toBeVisible()
      await expect(page.getByTestId('reports-member')).toHaveCount(seesTeam ? 1 : 0)
    })

    expect(consoleErrors).toEqual([])
  })
}
