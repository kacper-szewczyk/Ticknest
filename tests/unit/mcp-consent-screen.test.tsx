// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from 'firebase/auth'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeAppLanguage } from '../../src/i18n'
import { PALETTES } from '../../src/palettes'
import { createAppTheme } from '../../src/theme'

const mcp = vi.hoisted(() => ({
  approveMcpAuthorization: vi.fn(),
  denyMcpAuthorization: vi.fn(),
  getMcpAuthorizationRequest: vi.fn(),
}))
const auth = vi.hoisted(() => ({ signOutUser: vi.fn() }))

vi.mock('../../src/lib/mcp', () => mcp)
vi.mock('../../src/lib/firebase', () => ({ callFunction: vi.fn() }))
vi.mock('../../src/lib/auth', () => auth)

const { McpConsentScreen } = await import('../../src/McpConsentScreen')
const { mcpAuthRequestId, withoutMcpAuthRequest } = await import('../../src/lib/mcpLink')

const REQUEST_ID = 'a'.repeat(43)
const assign = vi.fn()

function notFound(): Error {
  return Object.assign(new Error('expired'), { code: 'functions/not-found' })
}

function renderScreen() {
  return render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <McpConsentScreen user={{ email: 'ada@example.com' } as User} requestId={REQUEST_ID} />
    </ThemeProvider>,
  )
}

beforeEach(async () => {
  await changeAppLanguage('en')
  vi.stubGlobal('location', { ...window.location, href: 'https://app.example/?mcpAuthRequest=x', assign })
  mcp.getMcpAuthorizationRequest.mockResolvedValue({ clientName: 'Claude', redirectHost: 'claude.ai' })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('mcpAuthRequestId', () => {
  it('reads a well-formed request ID and ignores anything else', () => {
    expect(mcpAuthRequestId(`https://app.example/?mcpAuthRequest=${REQUEST_ID}`)).toBe(REQUEST_ID)
    expect(mcpAuthRequestId('https://app.example/?mcpAuthRequest=short')).toBeNull()
    expect(mcpAuthRequestId('https://app.example/')).toBeNull()
  })

  it('removes only the request from the URL', () => {
    expect(withoutMcpAuthRequest(`https://app.example/?mcpAuthRequest=${REQUEST_ID}&x=1#reports`)).toBe(
      'https://app.example/?x=1#reports',
    )
  })
})

describe('McpConsentScreen', () => {
  it('names the app, where it returns to and who is signed in', async () => {
    renderScreen()
    expect(await screen.findByRole('heading', { name: 'Allow Claude to use Tickness as you?' })).toBeTruthy()
    expect(screen.getByText('When you allow it, you return to claude.ai.')).toBeTruthy()
    expect(screen.getByText(/Signed in as ada@example.com/)).toBeTruthy()
    expect(mcp.getMcpAuthorizationRequest).toHaveBeenCalledWith(REQUEST_ID)
  })

  it('returns to the app with the code after Allow', async () => {
    mcp.approveMcpAuthorization.mockResolvedValue('https://claude.ai/cb?code=abc&state=s')
    renderScreen()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?code=abc&state=s'))
    expect(mcp.approveMcpAuthorization).toHaveBeenCalledWith(REQUEST_ID)
    expect(screen.getByText('Returning to claude.ai…')).toBeTruthy()
  })

  it('tells the app the user declined after Deny', async () => {
    mcp.denyMcpAuthorization.mockResolvedValue('https://claude.ai/cb?error=access_denied')
    renderScreen()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Deny' }))
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/cb?error=access_denied'))
    expect(mcp.approveMcpAuthorization).not.toHaveBeenCalled()
  })

  it('explains an expired request and offers the way back to Tickness', async () => {
    mcp.getMcpAuthorizationRequest.mockRejectedValue(notFound())
    renderScreen()
    expect(await screen.findByText(/has expired or was already used/)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Go to Tickness' }))
    expect(assign).toHaveBeenCalledWith('https://app.example/')
  })

  it('treats a malformed request like an expired one, without asking the server', async () => {
    render(
      <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
        <McpConsentScreen user={{ email: 'ada@example.com' } as User} requestId="not-a-request" />
      </ThemeProvider>,
    )
    expect(await screen.findByText(/has expired or was already used/)).toBeTruthy()
    expect(mcp.getMcpAuthorizationRequest).not.toHaveBeenCalled()
  })

  it('keeps the choice open when approving fails for another reason', async () => {
    mcp.approveMcpAuthorization.mockRejectedValue(new Error('internal'))
    renderScreen()
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Allow' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Allow' }) as HTMLButtonElement).disabled).toBe(false)
    expect(assign).not.toHaveBeenCalled()
  })
})
