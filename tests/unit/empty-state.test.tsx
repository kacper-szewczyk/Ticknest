// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { EmptyState } from '../../src/ui'

afterEach(cleanup)

describe('EmptyState', () => {
  it('shows the title, description and action, with a decorative icon', () => {
    render(
      <EmptyState
        size="large"
        icon="invoices"
        testId="empty"
        title="No invoices yet"
        description="Invoices you create are listed here."
        action={<button type="button">Create invoice</button>}
      />,
    )

    const empty = screen.getByTestId('empty')
    expect(empty.dataset.emptyState).toBe('large')
    expect(screen.getByText('No invoices yet')).toBeTruthy()
    expect(screen.getByText('Invoices you create are listed here.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create invoice' })).toBeTruthy()
    expect(empty.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('never adds a heading, so the page outline stays the same', () => {
    render(<EmptyState title="Nothing tracked this week" />)

    expect(screen.queryByRole('heading')).toBeNull()
    expect(screen.getByText('Nothing tracked this week').tagName).toBe('P')
  })

  it('is compact by default and leaves out what it is not given', () => {
    render(<EmptyState testId="empty" title="No members match these filters" />)

    const empty = screen.getByTestId('empty')
    expect(empty.dataset.emptyState).toBe('compact')
    expect(empty.querySelector('svg')).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
