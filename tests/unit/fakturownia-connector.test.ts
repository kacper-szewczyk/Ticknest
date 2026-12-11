// The Fakturownia connector's mapping of Tickness invoices and credentials to Fakturownia's API.
import { describe, expect, it } from 'vitest'
import {
  fakturownia,
  fakturowniaBuyer,
  fakturowniaPosition,
  normalizeSubdomain,
} from '../../functions/src/invoicing/connectors/fakturownia'
import { CredentialsError } from '../../functions/src/invoicing/connectors/types'

describe('fakturowniaBuyer', () => {
  it('maps a company with a NIP', () => {
    expect(
      fakturowniaBuyer(
        'Acme',
        {
          buyerType: 'company',
          legalName: '',
          taxIdKind: 'nip',
          taxId: '5252445767',
          street: 'Prosta 1',
          postcode: '00-001',
          city: 'Warszawa',
          country: 'PL',
          email: 'billing@acme.test',
          currency: '',
        },
        undefined,
      ),
    ).toEqual({
      buyer_company: true,
      buyer_name: 'Acme',
      buyer_tax_no: '5252445767',
      buyer_tax_no_kind: '',
      buyer_street: 'Prosta 1',
      buyer_post_code: '00-001',
      buyer_city: 'Warszawa',
      buyer_country: 'PL',
      buyer_email: 'billing@acme.test',
    })
  })

  it('maps an EU VAT number and a company without a tax ID', () => {
    const base = {
      buyerType: 'company' as const,
      legalName: 'Acme GmbH',
      taxId: 'DE123456789',
      street: '',
      postcode: '',
      city: '',
      country: 'DE',
      email: '',
      currency: 'EUR',
    }
    expect(fakturowniaBuyer('Acme', { ...base, taxIdKind: 'euVat' }, undefined)).toMatchObject({
      buyer_name: 'Acme GmbH',
      buyer_tax_no_kind: 'nip_ue',
    })
    expect(fakturowniaBuyer('Acme', { ...base, taxIdKind: 'none' }, undefined)).toMatchObject({
      buyer_tax_no: '',
      buyer_tax_no_kind: 'empty',
    })
  })

  it('maps a private person', () => {
    expect(
      fakturowniaBuyer(
        'Jan',
        { buyerType: 'person', country: 'PL', currency: '' },
        { firstName: 'Jan', lastName: 'Kowalski', street: 'Długa 2', postcode: '00-002', city: 'Kraków', email: '' },
      ),
    ).toMatchObject({
      buyer_company: false,
      buyer_name: 'Jan Kowalski',
      buyer_first_name: 'Jan',
      buyer_last_name: 'Kowalski',
      buyer_city: 'Kraków',
    })
  })
})

describe('normalizeSubdomain', () => {
  it('accepts a prefix, a host or a URL', () => {
    expect(normalizeSubdomain('MyCompany')).toBe('mycompany')
    expect(normalizeSubdomain('my-company.fakturownia.pl')).toBe('my-company')
    expect(normalizeSubdomain('https://acme.fakturownia.pl/invoices')).toBe('acme')
  })

  it('rejects anything that could change the host', () => {
    expect(normalizeSubdomain('evil.example.com')).toBeNull()
    expect(normalizeSubdomain('acme@evil.test')).toBeNull()
    expect(normalizeSubdomain('-acme')).toBeNull()
    expect(normalizeSubdomain('')).toBeNull()
  })
})

describe('fakturowniaPosition', () => {
  it('sends the preview totals, with the gross total that rounds back to the net', () => {
    expect(
      fakturowniaPosition({ name: 'Site', quantityHundredths: 133, priceNetMinor: 15050, totalNetMinor: 20017 }, '23'),
    ).toEqual({
      name: 'Site',
      quantity: '1.33',
      quantity_unit: 'h',
      price_net: '150.50',
      total_price_net: '200.17',
      total_price_gross: '246.21',
      tax: '23',
    })
  })
})

describe('the Fakturownia connector', () => {
  it('normalizes the credentials the owner types', () => {
    expect(
      fakturownia.readCredentials({ subdomain: 'https://Acme.fakturownia.pl/', apiToken: ' token-1234 ' }),
    ).toEqual({
      subdomain: 'acme',
      apiToken: 'token-1234',
    })
  })

  it('refuses an address or token that is not valid', () => {
    expect(() => fakturownia.readCredentials({ subdomain: 'evil.example.com', apiToken: 'token-1234' })).toThrow(
      new CredentialsError('fakturowniaAddressRequired'),
    )
    expect(() => fakturownia.readCredentials({ subdomain: 'acme', apiToken: 'short' })).toThrow(
      new CredentialsError('invalidApiToken'),
    )
  })

  it('shows the account and only the last characters of the token', () => {
    expect(fakturownia.summary({ subdomain: 'acme', apiToken: 'token-1234' })).toEqual({
      accountLabel: 'acme.fakturownia.pl',
      last4: '1234',
    })
  })
})
