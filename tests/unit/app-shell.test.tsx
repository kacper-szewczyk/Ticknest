// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from '../../src/AppShell'
import { useSidebarControls } from '../../src/sidebarControls'
import { PALETTES } from '../../src/palettes'
import { createAppTheme } from '../../src/theme'

const STORAGE_KEY = 'ticknest.sidebarCollapsed'

function CompactHeader() {
  const { expand } = useSidebarControls()
  return (
    <button type="button" onClick={expand}>
      Compact workspace
    </button>
  )
}

function renderShell(onNavigate = vi.fn()) {
  render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <AppShell
        brand={<span>Full brand</span>}
        header={<span>Workspace switcher</span>}
        items={[
          { value: 'home', label: 'Home', icon: null, section: 'Track' },
          { value: 'reports', label: 'Reports', icon: null, section: 'Analyze' },
          {
            value: 'approvals',
            label: 'Approvals',
            icon: null,
            section: 'Manage',
            badge: <span>3</span>,
            badgeLabel: '3 requests waiting',
          },
        ]}
        active="home"
        onNavigate={onNavigate}
        footer={<span>Full footer</span>}
        compactBrand={<span>Mark</span>}
        compactHeader={<CompactHeader />}
        compactFooter={<span>Compact footer</span>}
        mainId="main-content"
      >
        <main id="main-content" tabIndex={-1}>
          <p>Page content</p>
        </main>
      </AppShell>
    </ThemeProvider>,
  )
  return { onNavigate, sidebar: screen.getByRole('complementary', { name: 'Sidebar' }) }
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AppShell desktop sidebar', () => {
  it('starts expanded with a collapse button', () => {
    const { sidebar } = renderShell()
    const collapse = within(sidebar).getByRole('button', { name: 'Collapse sidebar' })
    expect(collapse.getAttribute('aria-expanded')).toBe('true')
    expect(collapse.getAttribute('aria-controls')).toBe(sidebar.id)
    expect(within(sidebar).getByText('Full brand')).toBeTruthy()
    expect(within(sidebar).getByText('Workspace switcher')).toBeTruthy()
    expect(within(sidebar).getByText('Full footer')).toBeTruthy()
    expect(within(sidebar).queryByText('Mark')).toBeNull()
  })

  it('collapses to an icon rail, remembers it and moves focus to the expand button', async () => {
    const { sidebar, onNavigate } = renderShell()
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Collapse sidebar' }))

    const expand = within(sidebar).getByRole('button', { name: 'Expand sidebar' })
    expect(expand.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(expand)
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('true')

    // The full sidebar is unmounted, so its links can't take focus.
    expect(within(sidebar).queryByText('Full brand')).toBeNull()
    expect(within(sidebar).queryByText('Workspace switcher')).toBeNull()
    expect(within(sidebar).queryByText('Full footer')).toBeNull()
    expect(within(sidebar).getByText('Mark')).toBeTruthy()
    expect(within(sidebar).getByText('Compact footer')).toBeTruthy()

    // Icon-only items keep their names and still navigate.
    const home = within(sidebar).getByRole('button', { name: 'Home' })
    expect(home.getAttribute('aria-current')).toBe('page')
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Reports' }))
    expect(onNavigate).toHaveBeenCalledWith('reports')
  })

  it('expands again and forgets the collapsed state', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'true')
    const { sidebar } = renderShell()
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Expand sidebar' }))

    const collapse = within(sidebar).getByRole('button', { name: 'Collapse sidebar' })
    expect(document.activeElement).toBe(collapse)
    expect(within(sidebar).getByText('Workspace switcher')).toBeTruthy()
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull()
  })

  it('lets the compact header expand the sidebar', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'true')
    const { sidebar } = renderShell()
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Compact workspace' }))
    expect(within(sidebar).getByText('Workspace switcher')).toBeTruthy()
  })

  it('restores the saved collapsed state on load', () => {
    window.localStorage.setItem(STORAGE_KEY, 'true')
    const { sidebar } = renderShell()
    expect(within(sidebar).getByRole('button', { name: 'Expand sidebar' })).toBeTruthy()
    expect(within(sidebar).queryByRole('button', { name: 'Collapse sidebar' })).toBeNull()
  })

  it('falls back to expanded when storage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { sidebar } = renderShell()
    await userEvent.click(within(sidebar).getByRole('button', { name: 'Collapse sidebar' }))
    expect(within(sidebar).getByRole('button', { name: 'Expand sidebar' })).toBeTruthy()
  })

  it('keeps the small-screen drawer showing the full sidebar while collapsed', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'true')
    renderShell()
    // jsdom applies media queries at a fixed 1024px viewport that tests cannot resize, so the small-screen header
    // and drawer are display: none here. `hidden: true` finds them anyway.
    await userEvent.click(screen.getByRole('button', { name: 'Open navigation', hidden: true }))
    const drawer = screen.getByRole('presentation', { hidden: true })
    expect(within(drawer).getByText('Full brand')).toBeTruthy()
    expect(within(drawer).getByText('Workspace switcher')).toBeTruthy()
    expect(within(drawer).queryByRole('button', { name: 'Collapse sidebar', hidden: true })).toBeNull()
  })

  it('reads the badge as text in the expanded sidebar', () => {
    const { sidebar } = renderShell()
    // Named by its content (label + hidden badge text), not an aria-label, so it keeps the visible label.
    const approvals = within(sidebar).getByRole('button', { name: 'Approvals 3 requests waiting' })
    // The visible count is hidden from assistive tech, so it isn't read twice.
    expect(within(approvals).getByText('3').closest('[aria-hidden="true"]')).toBeTruthy()
  })

  it('adds the badge to the accessible name and tooltip in the collapsed rail', async () => {
    window.localStorage.setItem(STORAGE_KEY, 'true')
    const { sidebar } = renderShell()
    const approvals = within(sidebar).getByRole('button', { name: 'Approvals, 3 requests waiting' })
    await userEvent.hover(approvals)
    expect((await screen.findByRole('tooltip')).textContent).toBe('Approvals, 3 requests waiting')
    expect(within(sidebar).getByRole('button', { name: 'Reports' })).toBeTruthy()
  })

  it('names the small-screen drawer and points the menu button at it', async () => {
    renderShell()
    const menuButton = screen.getByRole('button', { name: 'Open navigation', hidden: true })
    await userEvent.click(menuButton)
    const drawer = screen.getByRole('dialog', { name: 'Main navigation', hidden: true })
    expect(menuButton.getAttribute('aria-controls')).toBe(drawer.id)
    expect(menuButton.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('AppShell skip link and outline', () => {
  it('offers a skip link as the first stop and moves focus into main', async () => {
    renderShell()
    await userEvent.tab()
    const skipLink = screen.getByRole('link', { name: 'Skip to main content' })
    expect(document.activeElement).toBe(skipLink)
    const hashBefore = window.location.hash
    await userEvent.click(skipLink)
    expect(document.activeElement).toBe(screen.getByRole('main'))
    // The hash holds the current view, so the link must not change it.
    expect(window.location.hash).toBe(hashBefore)
  })

  it('labels the navigation groups without adding headings to the sidebar', () => {
    const { sidebar } = renderShell()
    expect(within(sidebar).queryAllByRole('heading')).toHaveLength(0)
    const track = within(sidebar).getByRole('list', { name: 'TRACK' })
    expect(within(track).getByRole('button', { name: 'Home' })).toBeTruthy()
    expect(within(sidebar).getByRole('list', { name: 'ANALYZE' })).toBeTruthy()
  })
})

describe('AppShell version footer', () => {
  it('shows the version in a footer after the page content, not in the sidebar', () => {
    const { sidebar } = renderShell()
    const footer = screen.getByRole('contentinfo')
    expect(footer.textContent).toBe('Tickness v9.8.7')
    expect(sidebar.contains(footer)).toBe(false)
    const main = screen.getByRole('main')
    expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
