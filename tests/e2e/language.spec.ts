// The only spec that checks translated text: switching the interface language, and the choice persisting. Every
// other spec finds elements by test id and passes in any language. The expected text comes from the app's own
// catalogs, so a copy edit does not break these checks either.
import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { DemoAccountRole } from '../../functions/src/demo/accounts.ts'
import { LANGUAGE_NAMES, SUPPORTED_LANGUAGES, type AppLanguage } from '../../src/i18n/languages.ts'
import { demoAccount, expect, navigateTo, reseedEmulators, test } from './fixtures'

type Catalog = {
  auth: { titleSignIn: string; signIn: string }
  language: { current: string; saved: string }
  nav: { settings: string; timesheet: string }
}

const CATALOGS = Object.fromEntries(
  SUPPORTED_LANGUAGES.map((language) => [
    language,
    JSON.parse(readFileSync(`src/locales/${language}.json`, 'utf8')) as Catalog,
  ]),
) as Record<AppLanguage, Catalog>

/** The language picker's accessible name, e.g. "Language: English" or "Język: Polski". */
function pickerName(language: AppLanguage): string {
  return CATALOGS[language].language.current.replace('{{language}}', LANGUAGE_NAMES[language])
}

/** The visible language picker: on the sign-in screen, or in the sidebar. */
function picker(page: Page) {
  return page.getByTestId('language-menu').filter({ visible: true })
}

async function chooseLanguage(page: Page, language: AppLanguage): Promise<void> {
  await picker(page).click()
  await page.getByTestId(`language-option-${language}`).click()
}

/** Checks the whole interface is in `language`: the `lang` attribute, the picker, and the sidebar or sign-in. */
async function expectLanguage(page: Page, language: AppLanguage, where: 'sign-in' | 'workspace'): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('lang', language)
  await expect(picker(page)).toHaveAttribute('data-language', language)
  await expect(picker(page)).toHaveAccessibleName(pickerName(language))
  if (where === 'sign-in') {
    await expect(page.getByTestId('auth-heading')).toHaveText(CATALOGS[language].auth.titleSignIn)
    await expect(page.getByTestId('auth-submit')).toHaveText(CATALOGS[language].auth.signIn)
  } else {
    await expect(page.getByTestId('nav-settings').filter({ visible: true })).toHaveText(CATALOGS[language].nav.settings)
    await expect(page.getByTestId('nav-timesheet').filter({ visible: true })).toHaveText(
      CATALOGS[language].nav.timesheet,
    )
  }
}

/** Signs in with a demo account without waiting for English: the account may have another language saved. */
async function useDemoAccount(page: Page, role: DemoAccountRole): Promise<void> {
  await page.goto('/')
  await page
    .getByTestId('demo-account')
    .filter({ hasText: demoAccount(role).email })
    .getByTestId('demo-account-use')
    .click()
  await expect(page.getByTestId('timer')).toBeVisible()
}

// Whatever locale the rest of the suite runs in (E2E_LOCALE), these tests start from an English browser.
test.use({ locale: 'en-GB' })

test.beforeAll(reseedEmulators)

test('a visitor switches the sign-in screen between English, Spanish and Polish, and it stays after a reload', async ({
  page,
}) => {
  await page.goto('/')
  await expectLanguage(page, 'en', 'sign-in')
  await expect(picker(page)).toBeInViewport()

  await chooseLanguage(page, 'es')
  await expectLanguage(page, 'es', 'sign-in')
  await page.reload()
  await expectLanguage(page, 'es', 'sign-in')

  await chooseLanguage(page, 'pl')
  await expectLanguage(page, 'pl', 'sign-in')
  await page.reload()
  await expectLanguage(page, 'pl', 'sign-in')

  await chooseLanguage(page, 'en')
  await expectLanguage(page, 'en', 'sign-in')
  await page.reload()
  await expectLanguage(page, 'en', 'sign-in')
})

test.describe('with a browser that prefers Polish', () => {
  test.use({ locale: 'pl-PL' })

  test('the sign-in screen starts in Polish', async ({ page }) => {
    await page.goto('/')
    await expectLanguage(page, 'pl', 'sign-in')
    await expect(picker(page)).toBeInViewport()
  })
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('the sign-in language picker is visible without scrolling', async ({ page }) => {
    await page.goto('/')
    await expect(picker(page)).toBeInViewport()
    await expect(picker(page)).toHaveAccessibleName(pickerName('en'))
  })
})

test('a signed-in user switches language from the sidebar, without opening Settings', async ({ page }) => {
  await useDemoAccount(page, 'manager')
  await expectLanguage(page, 'en', 'workspace')

  await chooseLanguage(page, 'es')
  await expectLanguage(page, 'es', 'workspace')

  await chooseLanguage(page, 'pl')
  await expectLanguage(page, 'pl', 'workspace')
  await page.reload()
  await expectLanguage(page, 'pl', 'workspace')

  // Put it back, so other tests using this account start in English.
  await chooseLanguage(page, 'en')
  await expectLanguage(page, 'en', 'workspace')
})

test('a language chosen in Settings follows the user to another device', async ({ page, browser }) => {
  await useDemoAccount(page, 'member')
  await navigateTo(page, 'settings')

  await page.getByTestId('language-settings').getByTestId('language-select').selectOption('pl')

  await expect(page.getByTestId('language-saved')).toHaveText(CATALOGS.pl.language.saved)
  await expectLanguage(page, 'pl', 'workspace')

  // A fresh browser context has no cached language, so Polish can only come from the profile.
  const otherDevice = await browser.newContext({ locale: 'en-GB', timezoneId: 'Europe/Warsaw' })
  const otherPage = await otherDevice.newPage()
  await useDemoAccount(otherPage, 'member')
  await expectLanguage(otherPage, 'pl', 'workspace')
  await otherDevice.close()
})
