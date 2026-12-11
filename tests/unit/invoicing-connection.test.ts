// How the web app reads invoicing connections and invoices, in the connector shape and in Fakturownia's older one.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { changeAppLanguage } from '../../src/i18n'
vi.mock('../../src/lib/firebase', () => ({ db: {}, functions: {} }))

import { invoiceUrl, invoicingErrorMessage, readConnection, readInvoice } from '../../src/lib/invoicing'

describe('readConnection', () => {
  it('reads a connection stored by a connector', () => {
    expect(
      readConnection('fake', { provider: 'fake', accountLabel: 'Test invoicing', last4: 'abcd', lastTaxRate: '8' }),
    ).toEqual({ connectorId: 'fake', accountLabel: 'Test invoicing', last4: 'abcd', lastTaxRate: '8' })
  })

  it('reads a Fakturownia connection stored before connectors', () => {
    expect(readConnection('fakturownia', { provider: 'fakturownia', subdomain: 'acme', tokenLast4: 'oken' })).toEqual({
      connectorId: 'fakturownia',
      accountLabel: 'acme.fakturownia.pl',
      last4: 'oken',
      lastTaxRate: null,
    })
  })

  it('ignores a document without an account', () => {
    expect(readConnection('fake', { lastTaxRate: '23' })).toBeNull()
  })
})

describe('invoiceUrl', () => {
  const fakturownia = {
    connectorId: 'fakturownia',
    accountLabel: 'acme.fakturownia.pl',
    last4: 'oken',
    lastTaxRate: null,
  }

  it('uses the stored link', () => {
    const invoice = readInvoice('a', { provider: 'fake', url: 'https://tool.test/invoices/1', externalId: 'x1' })
    expect(invoiceUrl(invoice, null)).toBe('https://tool.test/invoices/1')
  })

  it("builds an older Fakturownia invoice's link from its share token while Fakturownia is connected", () => {
    const invoice = readInvoice('a', { externalId: 101, token: 'tok 101' })
    expect(invoice.provider).toBe('fakturownia')
    expect(invoiceUrl(invoice, fakturownia)).toBe('https://acme.fakturownia.pl/invoice/tok%20101')
    expect(invoiceUrl(invoice, null)).toBeNull()
    expect(invoiceUrl(invoice, { ...fakturownia, connectorId: 'fake', accountLabel: 'Test invoicing' })).toBeNull()
  })

  it('never links outside https', () => {
    expect(invoiceUrl(readInvoice('a', { provider: 'fake', url: 'javascript:alert(1)' }), null)).toBeNull()
  })
})

describe('invoicingErrorMessage', () => {
  afterEach(async () => {
    await changeAppLanguage('en', { remember: false })
  })

  function failure(details: Record<string, unknown>): Error {
    return Object.assign(new Error('fallback'), { code: 'functions/failed-precondition', details })
  }

  it("names the tool and adds the tool's own messages", () => {
    expect(
      invoicingErrorMessage(
        failure({ reason: 'connector.validation', connector: 'Fakturownia', messages: ['buyer_tax_no: is invalid'] }),
      ),
    ).toBe('Fakturownia did not accept the invoice: buyer_tax_no: is invalid')
  })

  it('explains that another tool has to be disconnected first', async () => {
    expect(invoicingErrorMessage(failure({ reason: 'otherConnected', connector: 'Fakturownia' }))).toBe(
      'Disconnect Fakturownia before connecting another invoicing service.',
    )
    await changeAppLanguage('pl', { remember: false })
    expect(invoicingErrorMessage(failure({ reason: 'notConnected', connector: '' }))).toBe(
      'Najpierw połącz serwis do fakturowania w Ustawieniach.',
    )
  })
})
