// @vitest-environment jsdom
import { ThemeProvider } from '@mui/material/styles'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Catalog } from '../../src/lib/catalog'
import type { WorkspaceRates } from '../../src/lib/rates'
import type { WorkspaceMember } from '../../src/lib/workspaces'
import { PALETTES } from '../../src/palettes'
import { RatesPanel } from '../../src/RatesPanel'
import { createAppTheme } from '../../src/theme'

const mocks = vi.hoisted(() => ({
  rates: null as WorkspaceRates | null,
  emitRates: null as ((rates: WorkspaceRates) => void) | null,
  saveRate: vi.fn(async () => {}),
  clearRate: vi.fn(async () => {}),
  saveWorkspaceRate: vi.fn(async () => {}),
  recalculateEntryRates: vi.fn(async () => ({
    entryCount: 3,
    changedCount: 2,
    skippedCount: 1,
    before: [{ currency: 'PLN', amountMinor: 30000 }],
    after: [{ currency: 'PLN', amountMinor: 27000 }],
  })),
}))

vi.mock('../../src/lib/rates', () => ({
  subscribeToRates: (_workspaceId: string, onChange: (rates: WorkspaceRates) => void) => {
    mocks.emitRates = onChange
    if (mocks.rates) onChange(mocks.rates)
    return () => {}
  },
  saveRate: mocks.saveRate,
  clearRate: mocks.clearRate,
  saveWorkspaceRate: mocks.saveWorkspaceRate,
  recalculateEntryRates: mocks.recalculateEntryRates,
}))

const MEMBERS: WorkspaceMember[] = [
  { uid: 'ada', email: 'ada@example.com', displayName: 'Ada Lovelace', role: 'member', joinedAt: null },
]

vi.mock('../../src/lib/workspaces', () => ({
  subscribeToWorkspaceMembers: (_workspaceId: string, onChange: (members: WorkspaceMember[]) => void) => {
    onChange(MEMBERS)
    return () => {}
  },
}))

const CATALOG = {
  clients: [{ id: 'acme', name: 'Acme', archived: false }],
  projects: [
    {
      id: 'site',
      name: 'Website',
      clientId: 'acme',
      description: '',
      color: '#000',
      estimateMinutes: null,
      archived: false,
    },
  ],
  tasks: [],
} as Catalog

function renderPanel() {
  return render(
    <ThemeProvider theme={createAppTheme(PALETTES.forest)}>
      <RatesPanel workspaceId="w1" currentUserId="owner" catalog={CATALOG} />
    </ThemeProvider>,
  )
}

afterEach(() => {
  cleanup()
  mocks.rates = null
  mocks.emitRates = null
  vi.clearAllMocks()
})

describe('RatesPanel', () => {
  it('asks for a default currency before rates can be set', async () => {
    mocks.rates = { currency: null, rates: new Map() }
    renderPanel()
    expect(await screen.findByText('Choose a default currency above before setting rates.')).toBeTruthy()
    expect(screen.getByLabelText('Hourly rate for Acme').hasAttribute('disabled')).toBe(true)
  })

  it('keeps the saved notice when the stored defaults arrive', async () => {
    const events = userEvent.setup()
    mocks.rates = { currency: null, rates: new Map() }
    mocks.saveWorkspaceRate.mockImplementationOnce(async () => {
      act(() =>
        mocks.emitRates?.({
          currency: 'PLN',
          rates: new Map([['workspace', { id: 'workspace', level: 'workspace', hourlyRateMinor: 15000 }]]),
        }),
      )
    })
    renderPanel()
    await events.selectOptions(screen.getByLabelText(/Default currency/), 'PLN')
    await events.type(screen.getByLabelText('Default hourly rate'), '150')
    await events.click(screen.getByRole('button', { name: 'Save defaults' }))
    expect(await screen.findByText(/^Rates saved\./)).toBeTruthy()
    expect(mocks.saveWorkspaceRate).toHaveBeenCalledWith('w1', 'owner', 'PLN', 15000)
    expect(screen.queryByText('Choose a default currency above before setting rates.')).toBeNull()
    expect((screen.getByLabelText('Default hourly rate') as HTMLInputElement).value).toBe('150.00')
  })

  it('resets the default drafts when the stored defaults change elsewhere', async () => {
    const events = userEvent.setup()
    mocks.rates = {
      currency: 'PLN',
      rates: new Map([['workspace', { id: 'workspace', level: 'workspace', hourlyRateMinor: 15000 }]]),
    }
    renderPanel()
    const rate = () => screen.getByLabelText('Default hourly rate') as HTMLInputElement
    await events.clear(rate())
    await events.type(rate(), '99')
    act(() =>
      mocks.emitRates?.({
        currency: 'EUR',
        rates: new Map([['workspace', { id: 'workspace', level: 'workspace', hourlyRateMinor: 20000 }]]),
      }),
    )
    expect(rate().value).toBe('200.00')
    expect((screen.getByLabelText(/Default currency/) as HTMLSelectElement).value).toBe('EUR')
  })

  it('saves a client rate in minor units', async () => {
    const events = userEvent.setup()
    mocks.rates = {
      currency: 'PLN',
      rates: new Map([['workspace', { id: 'workspace', level: 'workspace', hourlyRateMinor: null }]]),
    }
    renderPanel()
    await events.type(screen.getByLabelText('Hourly rate for Acme'), '150,50')
    await events.click(screen.getByRole('button', { name: 'Save the rate for Acme' }))
    await waitFor(() =>
      expect(mocks.saveRate).toHaveBeenCalledWith('w1', 'owner', { level: 'client', clientId: 'acme' }, 15050),
    )
  })

  it('rejects an invalid rate without saving', async () => {
    const events = userEvent.setup()
    mocks.rates = { currency: 'PLN', rates: new Map() }
    renderPanel()
    await events.type(screen.getByLabelText('Hourly rate for Website'), '12.345')
    await events.click(screen.getByRole('button', { name: 'Save the rate for Website' }))
    expect(await screen.findByText('Enter an hourly rate such as 150 or 150.50.')).toBeTruthy()
    expect(mocks.saveRate).not.toHaveBeenCalled()
  })

  it('previews a discount before applying it', async () => {
    const events = userEvent.setup()
    mocks.rates = { currency: 'PLN', rates: new Map() }
    renderPanel()
    await events.click(screen.getByRole('button', { name: 'Discount' }))
    await events.type(screen.getByLabelText('Discount (%)'), '10')
    const apply = screen.getByRole('button', { name: 'Apply' })
    expect(apply.hasAttribute('disabled')).toBe(true)
    await events.click(screen.getByRole('button', { name: 'Preview' }))
    expect(await screen.findByText('3 billable entries, 2 would change, 1 without an amount.')).toBeTruthy()
    expect(mocks.recalculateEntryRates).toHaveBeenLastCalledWith(
      expect.objectContaining({ workspaceId: 'w1', mode: 'discount', percent: 10, apply: false }),
    )
    await events.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() =>
      expect(mocks.recalculateEntryRates).toHaveBeenLastCalledWith(expect.objectContaining({ apply: true })),
    )
  })
})
