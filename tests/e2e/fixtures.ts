import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test as base, expect, type Page } from '@playwright/test'
import { DEMO_ACCOUNTS, type DemoAccountRole } from '../../functions/src/demo/accounts.ts'
import type { SettingsSection } from '../../src/lib/settingsSections.ts'
import type { WorkspaceView } from '../../src/lib/workspaceViews.ts'
import type { PaletteId } from '../../src/palettes.ts'

const run = promisify(execFile)

/**
 * Wipes the Auth and Firestore emulators and seeds the demo data, the same as `npm run demo:seed`.
 * Call it from `test.beforeAll` in every spec file, so each file starts from the same data.
 */
export async function reseedEmulators(): Promise<void> {
  await run(process.execPath, ['functions/lib/functions/src/demo/seed-emulators.js'], { env: process.env })
}

/** The first seeded demo account with `role`. */
export function demoAccount(role: DemoAccountRole) {
  const account = DEMO_ACCOUNTS.find((candidate) => candidate.role === role)
  if (!account) throw new Error(`No demo account with the ${role} role.`)
  return account
}

const PROJECT_ID = 'demo-ticknest'

function emulatorHost(variable: string, fallback: string): string {
  const host = process.env[variable] ?? fallback
  if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host)) throw new Error(`${variable} must be a local emulator.`)
  return host
}

/**
 * Saves `palette` on the demo account's profile, the same field the Appearance settings write. The app follows the
 * profile, so this is how a capture switches between the light and dark palettes. The emulators accept the
 * `Bearer owner` token as an admin, which bypasses the security rules.
 */
export async function setProfilePalette(role: DemoAccountRole, palette: PaletteId): Promise<void> {
  const authHost = emulatorHost('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099')
  const firestoreHost = emulatorHost('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8080')
  const headers = { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }

  const lookup = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:lookup`,
    { method: 'POST', headers, body: JSON.stringify({ email: [demoAccount(role).email] }) },
  )
  const { users } = (await lookup.json()) as { users?: { localId: string }[] }
  const uid = users?.[0]?.localId
  if (!uid) throw new Error(`No ${role} demo account in the Auth emulator; did the seed run?`)

  const update = await fetch(
    `http://${firestoreHost}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${uid}?updateMask.fieldPaths=palette`,
    { method: 'PATCH', headers, body: JSON.stringify({ fields: { palette: { stringValue: palette } } }) },
  )
  if (!update.ok) throw new Error(`Could not set the ${role} palette: ${update.status} ${await update.text()}`)
}

const DOCUMENTS = `projects/${PROJECT_ID}/databases/(default)/documents`

/** Signs a demo account in to the Auth emulator over REST and returns its ID token, to call Firestore as that user. */
export async function idTokenFor(role: DemoAccountRole): Promise<string> {
  const authHost = emulatorHost('FIREBASE_AUTH_EMULATOR_HOST', '127.0.0.1:9099')
  const { email, password } = demoAccount(role)
  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  )
  const { idToken } = (await response.json()) as { idToken?: string }
  if (!idToken) throw new Error(`Could not sign in the ${role} demo account: ${response.status}`)
  return idToken
}

/** The path (from `workspaces/`) of the one document in collection group `group` whose `name` is `name`. */
export async function findDocumentPath(group: string, name: string): Promise<string> {
  const firestoreHost = emulatorHost('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8080')
  const response = await fetch(`http://${firestoreHost}/v1/${DOCUMENTS}:runQuery`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: group, allDescendants: true }],
        where: { fieldFilter: { field: { fieldPath: 'name' }, op: 'EQUAL', value: { stringValue: name } } },
      },
    }),
  })
  const results = (await response.json()) as { document?: { name: string } }[]
  const paths = results.flatMap((result) => (result.document ? [result.document.name.split('/documents/')[1]!] : []))
  if (paths.length !== 1) throw new Error(`Expected one ${group} document named ${name}, found ${paths.length}.`)
  return paths[0]!
}

/**
 * Reads a document from the Firestore emulator as the user whose ID token is given, so the security rules apply.
 * Returns the HTTP status and the document's fields in Firestore's REST encoding.
 */
export async function readDocumentAs(
  idToken: string,
  path: string,
): Promise<{ status: number; fields: Record<string, unknown> }> {
  const firestoreHost = emulatorHost('FIRESTORE_EMULATOR_HOST', '127.0.0.1:8080')
  const response = await fetch(`http://${firestoreHost}/v1/${DOCUMENTS}/${path}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  })
  const body = (await response.json()) as { fields?: Record<string, unknown> }
  return { status: response.status, fields: body.fields ?? {} }
}

/**
 * The tests find elements by `data-testid` (see "Test ids" in CODING_STANDARDS.md), never by their text, so they
 * pass in any interface language. Only language.spec.ts checks translated text.
 */

/** Signs in with a demo account button on the sign-in screen and waits for the workspace. */
export async function signInAs(page: Page, role: DemoAccountRole): Promise<void> {
  const account = demoAccount(role)
  await page.goto('/')
  await page.getByTestId('demo-account').filter({ hasText: account.email }).getByTestId('demo-account-use').click()
  await expect(page.getByTestId('timer')).toBeVisible()
}

/** Opens the navigation drawer on small screens, where the sidebar is hidden; does nothing on large screens. */
export async function openNavigation(page: Page): Promise<void> {
  const button = page.getByTestId('nav-open')
  if (await button.isVisible()) {
    await button.click()
    await expect(page.getByTestId('nav-drawer')).toBeVisible()
  }
}

/** The sidebar (or drawer) button that opens `view`. Only the visible copy counts: the hidden sidebar has one too. */
export function navItem(page: Page, view: WorkspaceView) {
  return page.getByTestId(`nav-${view}`).filter({ visible: true })
}

/** Opens a view from the sidebar, through the navigation drawer on small screens, and waits until it shows. */
export async function navigateTo(page: Page, view: WorkspaceView): Promise<void> {
  await openNavigation(page)
  await navItem(page, view).click()
  await expect(page.getByTestId('main')).toHaveAttribute('data-view', view)
}

/** Opens Settings on one of its tabs. */
export async function openSettingsSection(page: Page, section: SettingsSection): Promise<void> {
  await navigateTo(page, 'settings')
  await page.getByTestId(`settings-tab-${section}`).click()
  await expect(page.getByTestId(`settings-panel-${section}`)).toBeVisible()
}

/** Signs out from the account menu in the sidebar footer, through the navigation drawer on small screens. */
export async function signOut(page: Page): Promise<void> {
  await openNavigation(page)
  await page.getByTestId('account-menu').filter({ visible: true }).click()
  await page.getByTestId('sign-out').click()
}

type Fixtures = {
  /** Console errors and uncaught exceptions on the page, collected for the whole test. */
  consoleErrors: string[]
}

export const test = base.extend<Fixtures>({
  // Not named `use`, which the React hooks lint rule would mistake for React's `use` hook.
  consoleErrors: async ({ page }, provide) => {
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    await provide(errors)
  },
})

export { expect }
