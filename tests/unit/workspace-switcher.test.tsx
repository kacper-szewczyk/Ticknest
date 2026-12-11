// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PALETTES } from '../../src/palettes'
import { SidebarControlsContext } from '../../src/sidebarControls'
import { createAppTheme } from '../../src/theme'
import { CompactWorkspaceSwitcher, WorkspaceSwitcher } from '../../src/WorkspaceSwitcher'

const harbor = { id: 'w1', name: 'Harbor & Pine Studio' }
const north = { id: 'w2', name: 'Northwind' }

function renderWithTheme(ui: ReactNode, expand = vi.fn()) {
  return render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <SidebarControlsContext.Provider value={{ expand }}>{ui}</SidebarControlsContext.Provider>
    </ThemeProvider>,
  )
}

afterEach(() => {
  cleanup()
})

describe('WorkspaceSwitcher', () => {
  it('shows the only workspace as a title, without a select', () => {
    renderWithTheme(<WorkspaceSwitcher workspaces={[harbor]} activeId="w1" onChange={vi.fn()} />)

    expect(screen.getByText('Harbor & Pine Studio')).toBeTruthy()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('lets people switch when they belong to several workspaces', async () => {
    const onChange = vi.fn()
    renderWithTheme(<WorkspaceSwitcher workspaces={[harbor, north]} activeId="w1" onChange={onChange} />)

    const select = screen.getByRole('combobox', { name: 'Workspace' })
    await userEvent.selectOptions(select, 'w2')

    expect(onChange).toHaveBeenCalledWith('w2')
  })

  it('renders nothing without workspaces', () => {
    const { container } = renderWithTheme(<WorkspaceSwitcher workspaces={[]} activeId={null} onChange={vi.fn()} />)

    expect(container.textContent).toBe('')
  })
})

describe('CompactWorkspaceSwitcher', () => {
  it('is a plain badge naming the workspace when there is nothing to switch to', () => {
    renderWithTheme(<CompactWorkspaceSwitcher name="Harbor & Pine Studio" canSwitch={false} />)

    expect(screen.getByRole('img', { name: 'Workspace: Harbor & Pine Studio' })).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('expands the sidebar to reveal the select when there are several workspaces', async () => {
    const expand = vi.fn()
    renderWithTheme(<CompactWorkspaceSwitcher name="Harbor & Pine Studio" canSwitch />, expand)

    await userEvent.click(screen.getByRole('button', { name: 'Switch workspace (current: Harbor & Pine Studio)' }))

    expect(expand).toHaveBeenCalled()
  })
})
