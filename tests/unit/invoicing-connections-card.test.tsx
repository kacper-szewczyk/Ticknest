// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { changeAppLanguage } from '../../src/i18n'
import type { InvoicingConnection, InvoicingConnector } from '../../src/lib/invoicing'
import { PALETTES } from '../../src/palettes'
import { createAppTheme } from '../../src/theme'

const invoicing = vi.hoisted(() => {
  let emit: (connection: InvoicingConnection | null) => void = () => {}
  return {
    listInvoicingConnectors: vi.fn(),
    connectInvoicing: vi.fn(),
    disconnectInvoicing: vi.fn(),
    invoicingErrorMessage: (error: unknown) => (error instanceof Error ? error.message : 'error'),
    subscribeToInvoicingConnection: vi.fn((_workspaceId: string, onChange: typeof emit) => {
      emit = onChange
      return () => {}
    }),
    emit: (connection: InvoicingConnection | null) => emit(connection),
  }
})

vi.mock('../../src/lib/invoicing', () => invoicing)

const { InvoicingConnectionsCard } = await import('../../src/InvoicingConnectionsCard')

function connector(id: string, name: string, fields: string[]): InvoicingConnector {
  return {
    id,
    name,
    credentialFields: fields.map((field) => ({ id: field, secret: field !== 'subdomain', maxLength: 200 })),
    kinds: ['vat'],
    taxRates: ['23'],
    corrections: true,
    correctionReasonKinds: false,
    sendToKsef: false,
    exemptions: false,
  }
}

const FAKTUROWNIA = connector('fakturownia', 'Fakturownia', ['subdomain', 'apiToken'])
const INFAKT = connector('infakt', 'inFakt', ['apiKey'])
const INFAKT_CONNECTION: InvoicingConnection = {
  connectorId: 'infakt',
  accountLabel: 'Acme sp. z o.o.',
  last4: 'wxyz',
  lastTaxRate: null,
}

function renderCard() {
  return render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <InvoicingConnectionsCard workspaceId="w1" />
    </ThemeProvider>,
  )
}

beforeEach(async () => {
  await changeAppLanguage('en')
  invoicing.listInvoicingConnectors.mockResolvedValue([FAKTUROWNIA, INFAKT])
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('InvoicingConnectionsCard', () => {
  it('lists the services to choose from, without any credential fields', async () => {
    renderCard()
    act(() => invoicing.emit(null))
    expect(await screen.findByRole('heading', { name: 'Choose the service to create invoices in' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Fakturownia/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /inFakt/ })).toBeTruthy()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Connect' })).toBeNull()
  })

  it('shows only the chosen service’s fields, and Back returns to the list', async () => {
    renderCard()
    act(() => invoicing.emit(null))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /inFakt/ }))
    const heading = screen.getByRole('heading', { name: 'Connect inFakt' })
    expect(document.activeElement).toBe(heading)
    expect(screen.getByLabelText('API key')).toBeTruthy()
    expect(screen.queryByLabelText('API token')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Choose the service to create invoices in' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /inFakt/ }))
  })

  it('asks for every field before connecting', async () => {
    renderCard()
    act(() => invoicing.emit(null))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /Fakturownia/ }))
    await user.type(screen.getByLabelText('Account address'), 'acme')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(screen.getByText('Fill in every field.')).toBeTruthy()
    expect(invoicing.connectInvoicing).not.toHaveBeenCalled()
  })

  it('connects the chosen service and then shows only it', async () => {
    invoicing.connectInvoicing.mockResolvedValue(undefined)
    renderCard()
    act(() => invoicing.emit(null))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /inFakt/ }))
    await user.type(screen.getByLabelText('API key'), ' secret-key ')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(invoicing.connectInvoicing).toHaveBeenCalledWith('w1', 'infakt', { apiKey: 'secret-key' })

    act(() => invoicing.emit(INFAKT_CONNECTION))
    expect(await screen.findByText('inFakt is connected.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'inFakt' })).toBe(document.activeElement)
    expect(screen.getByText('Connected to Acme sp. z o.o. with the key ending in wxyz.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Fakturownia/ })).toBeNull()
  })

  it('keeps the form and shows the error when the service refuses the credentials', async () => {
    invoicing.connectInvoicing.mockRejectedValue(new Error('inFakt refused the key.'))
    renderCard()
    act(() => invoicing.emit(null))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /inFakt/ }))
    await user.type(screen.getByLabelText('API key'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Connect' }))
    expect(await screen.findByText('inFakt refused the key.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('disconnects after confirmation and goes back to the list', async () => {
    invoicing.disconnectInvoicing.mockResolvedValue(undefined)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderCard()
    act(() => invoicing.emit(INFAKT_CONNECTION))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Disconnect' }))
    expect(invoicing.disconnectInvoicing).toHaveBeenCalledWith('w1', 'infakt')

    act(() => invoicing.emit(null))
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Choose the service to create invoices in' })).toBeTruthy(),
    )
    expect(screen.getByText(/inFakt is disconnected/)).toBeTruthy()
  })
})
