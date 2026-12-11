// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from 'firebase/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppThemeProvider } from '../../src/AppThemeProvider'
import { type BeforeInstallPromptEvent, resetPwaStateForTests, watchPwaEvents } from '../../src/lib/pwa'

const signOutUser = vi.fn<() => Promise<void>>()
vi.mock('../../src/lib/auth', () => ({ signOutUser }))

const { AccountMenu } = await import('../../src/AccountMenu')
const user = { uid: 'u1', displayName: 'Ada Lovelace', email: 'ada@example.com' } as User
// The full button is named by its visible name and email; the avatar-only compact one by its label.
const triggerNames = { full: 'Ada Lovelace ada@example.com', compact: 'Account menu for ada@example.com' }
const triggerName = triggerNames.full

function renderMenu(compact = false) {
  render(
    <AppThemeProvider>
      <AccountMenu user={user} compact={compact} />
    </AppThemeProvider>,
  )
}

function offerInstall() {
  watchPwaEvents()
  const event = new Event('beforeinstallprompt', { cancelable: true }) as BeforeInstallPromptEvent
  Object.assign(event, {
    prompt: vi.fn().mockResolvedValue(undefined),
    userChoice: Promise.resolve({ outcome: 'accepted' }),
  })
  act(() => {
    window.dispatchEvent(event)
  })
  return event
}

beforeEach(() => {
  resetPwaStateForTests()
  signOutUser.mockResolvedValue()
})

afterEach(() => {
  cleanup()
  signOutUser.mockReset()
  resetPwaStateForTests()
})

describe('the account menu in the sidebar', () => {
  it('shows the name and email on a closed menu button', () => {
    renderMenu()
    const trigger = screen.getByRole('button', { name: triggerName })
    expect(trigger.textContent).toContain('Ada Lovelace')
    expect(trigger.textContent).toContain('ada@example.com')
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it.each([false, true])('signs out from the menu (compact: %s)', async (compact) => {
    renderMenu(compact)
    const actor = userEvent.setup()
    const triggerName = compact ? triggerNames.compact : triggerNames.full

    await actor.click(screen.getByRole('button', { name: triggerName }))
    const trigger = screen.getByRole('button', { name: triggerName, hidden: true })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(trigger.getAttribute('aria-controls')).toBe(screen.getByRole('menu').id)
    expect(screen.queryByRole('menuitem', { name: 'Install app' })).toBeNull()

    await actor.click(screen.getByRole('menuitem', { name: 'Sign out' }))
    expect(signOutUser).toHaveBeenCalledTimes(1)
  })

  it('opens from the keyboard and returns focus to the button on Escape', async () => {
    renderMenu()
    const actor = userEvent.setup()

    await actor.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: triggerName }))
    await actor.keyboard('{Enter}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Sign out' })))

    await actor.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    expect(document.activeElement).toBe(screen.getByRole('button', { name: triggerName }))
  })

  it('offers installation where the browser allows it', async () => {
    const event = offerInstall()
    renderMenu()
    const actor = userEvent.setup()

    await actor.click(screen.getByRole('button', { name: triggerName }))
    await actor.click(screen.getByRole('menuitem', { name: 'Install app' }))
    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(signOutUser).not.toHaveBeenCalled()

    await actor.click(screen.getByRole('button', { name: triggerName }))
    expect(screen.queryByRole('menuitem', { name: 'Install app' })).toBeNull()
  })
})
