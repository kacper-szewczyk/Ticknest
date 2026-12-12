// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { AppThemeProvider } from '../../src/AppThemeProvider'
import { changeAppLanguage } from '../../src/i18n'
import { LanguageMenu } from '../../src/LanguageMenu'

function renderMenu(iconOnly = false) {
  render(
    <AppThemeProvider>
      <LanguageMenu iconOnly={iconOnly} />
    </AppThemeProvider>,
  )
}

function flagIn(element: HTMLElement) {
  return element.querySelector('[data-flag]')
}

afterEach(async () => {
  cleanup()
  await changeAppLanguage('en')
  window.localStorage.clear()
})

describe('the language switcher flags', () => {
  it.each([false, true])(
    'shows the current language’s flag, hidden from screen readers (icon only: %s)',
    async (iconOnly) => {
      renderMenu(iconOnly)
      const actor = userEvent.setup()

      const trigger = screen.getByRole('button', { name: 'Language: English' })
      expect(flagIn(trigger)?.getAttribute('data-flag')).toBe('en')
      expect(flagIn(trigger)?.getAttribute('aria-hidden')).toBe('true')

      await actor.click(trigger)
      await actor.click(screen.getByRole('menuitemradio', { name: 'Polski' }))

      const switched = await screen.findByRole('button', { name: 'Język: Polski' })
      await waitFor(() => expect(flagIn(switched)?.getAttribute('data-flag')).toBe('pl'))
    },
  )

  it('shows each language’s flag next to its name in the menu', async () => {
    renderMenu()
    const actor = userEvent.setup()

    await actor.click(screen.getByRole('button', { name: 'Language: English' }))

    for (const [language, name] of [
      ['en', 'English'],
      ['es', 'Español'],
      ['pl', 'Polski'],
    ]) {
      const option = screen.getByRole('menuitemradio', { name })
      expect(flagIn(option)?.getAttribute('data-flag')).toBe(language)
    }
  })
})
