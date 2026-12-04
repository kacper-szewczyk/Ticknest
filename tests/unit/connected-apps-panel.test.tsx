// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeAppLanguage } from '../../src/i18n'
import type { McpConnection } from '../../src/lib/mcp'
import { PALETTES } from '../../src/palettes'
import { createAppTheme } from '../../src/theme'

const mcp = vi.hoisted(() => ({ listMcpConnections: vi.fn(), revokeMcpConnection: vi.fn() }))

vi.mock('../../src/lib/mcp', () => mcp)
vi.mock('../../src/lib/firebase', () => ({
  mcpServerUrl: 'https://europe-west1-acme.cloudfunctions.net/mcp',
}))

const { ConnectedAppsPanel } = await import('../../src/ConnectedAppsPanel')

const CLAUDE: McpConnection = {
  id: 'g1',
  clientName: 'Claude',
  createdAt: Date.UTC(2026, 10, 2),
  lastUsedAt: Date.UTC(2026, 11, 1),
}
const CURSOR: McpConnection = { id: 'g2', clientName: 'Cursor', createdAt: Date.UTC(2026, 10, 20), lastUsedAt: null }

function renderPanel() {
  return render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <ConnectedAppsPanel />
    </ThemeProvider>,
  )
}

beforeEach(async () => {
  await changeAppLanguage('en')
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ConnectedAppsPanel', () => {
  it('shows the MCP server URL and the connected apps', async () => {
    mcp.listMcpConnections.mockResolvedValue([CLAUDE, CURSOR])
    renderPanel()
    expect((screen.getByLabelText('MCP server URL') as HTMLInputElement).value).toBe(
      'https://europe-west1-acme.cloudfunctions.net/mcp',
    )
    expect(await screen.findByText('Claude')).toBeTruthy()
    expect(screen.getByText('Connected Nov 2, 2026 · Last used Dec 1, 2026')).toBeTruthy()
    expect(screen.getByText('Connected Nov 20, 2026')).toBeTruthy()
  })

  it('explains how to connect when nothing is connected', async () => {
    mcp.listMcpConnections.mockResolvedValue([])
    renderPanel()
    expect(await screen.findByText(/No apps are connected/)).toBeTruthy()
  })

  it('disconnects an app after confirmation', async () => {
    mcp.listMcpConnections.mockResolvedValue([CLAUDE, CURSOR])
    mcp.revokeMcpConnection.mockResolvedValue(undefined)
    renderPanel()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Disconnect Claude' }))
    expect(await screen.findByRole('dialog', { name: 'Disconnect Claude?' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(screen.queryByText('Claude')).toBeNull())
    expect(mcp.revokeMcpConnection).toHaveBeenCalledWith('g1')
    expect(screen.getByText('Claude was disconnected.')).toBeTruthy()
    expect(screen.getByText('Cursor')).toBeTruthy()
  })

  it('keeps the app listed when disconnecting fails', async () => {
    mcp.listMcpConnections.mockResolvedValue([CLAUDE])
    mcp.revokeMcpConnection.mockRejectedValue(new Error('offline'))
    renderPanel()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Disconnect Claude' }))
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }))
    expect(await screen.findByText('We couldn’t disconnect Claude. Try again.')).toBeTruthy()
    expect(screen.getByText('Claude')).toBeTruthy()
  })

  it('says when the list cannot be loaded', async () => {
    mcp.listMcpConnections.mockRejectedValue(new Error('offline'))
    renderPanel()
    expect(await screen.findByText(/couldn’t load your connected apps/)).toBeTruthy()
  })
})
