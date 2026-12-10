import { describe, expect, it } from 'vitest'
import {
  billingDraftFrom,
  billingFromDraft,
  emptyBillingDraft,
  isValidEuVat,
  isValidNip,
  missingInvoiceFields,
  readClientBilling,
  validateBillingDraft,
  type CompanyBilling,
} from '../../src/lib/clientBilling'

const company: CompanyBilling = {
  buyerType: 'company',
  legalName: 'Acme Sp. z o.o.',
  taxIdKind: 'nip',
  taxId: '5260250274',
  street: 'Prosta 1',
  postcode: '00-001',
  city: 'Warszawa',
  country: 'PL',
  email: 'faktury@acme.example',
  currency: 'PLN',
}

describe('isValidNip', () => {
  it('accepts a NIP with a correct check digit, with separators or a PL prefix', () => {
    for (const nip of ['5260250274', '526-025-02-74', '526 025 02 74', 'PL5260250274', 'pl 526-02-50-274']) {
      expect(isValidNip(nip)).toBe(true)
    }
  })

  it('refuses a wrong check digit, a wrong length, and letters', () => {
    for (const nip of ['5260250275', '526025027', '52602502740', '52602502AB', '']) {
      expect(isValidNip(nip)).toBe(false)
    }
  })
})

describe('isValidEuVat', () => {
  it('accepts an EU country prefix followed by 2 to 12 letters or digits', () => {
    for (const vat of ['DE123456789', 'de 123 456 789', 'EL123456789', 'NL123456789B01', 'XI123456789', 'FR12']) {
      expect(isValidEuVat(vat)).toBe(true)
    }
  })

  it('refuses a missing or non-EU prefix and bad lengths', () => {
    for (const vat of ['123456789', 'GR123456789', 'US123456789', 'GB123456789', 'DE1', 'DE1234567890123', 'DE12_34']) {
      expect(isValidEuVat(vat)).toBe(false)
    }
  })
})

describe('validateBillingDraft', () => {
  it('allows empty fields, so details can be saved incomplete', () => {
    expect(validateBillingDraft(emptyBillingDraft())).toEqual({})
  })

  it('checks the tax ID by kind, and the email, country and currency formats', () => {
    const draft = { ...emptyBillingDraft(), taxId: '123', email: 'not-an-email', country: 'pl', currency: 'EURO' }
    expect(validateBillingDraft(draft)).toEqual({
      taxId: 'nip',
      email: 'email',
      country: 'country',
      currency: 'currency',
    })
    expect(validateBillingDraft({ ...emptyBillingDraft(), taxIdKind: 'euVat', taxId: '123' })).toEqual({
      taxId: 'euVat',
    })
    expect(validateBillingDraft({ ...emptyBillingDraft(), taxIdKind: 'other', taxId: 'anything 123' })).toEqual({})
  })

  it("ignores a person's leftover tax ID", () => {
    expect(validateBillingDraft({ ...emptyBillingDraft(), buyerType: 'person', taxId: 'bad' })).toEqual({})
  })
})

describe('billingFromDraft', () => {
  it('trims fields and stores a NIP as digits and an EU VAT number without separators', () => {
    const draft = { ...billingDraftFrom(company, undefined), taxId: ' PL 526-025-02-74 ', city: ' Warszawa ' }
    expect(billingFromDraft(draft)).toEqual({ billing: { ...company, city: 'Warszawa' }, person: null })
    const vat = { ...draft, taxIdKind: 'euVat' as const, taxId: 'de 123.456.789' }
    expect(billingFromDraft(vat).billing).toMatchObject({ taxIdKind: 'euVat', taxId: 'DE123456789' })
  })

  it('drops the tax ID when the kind is none', () => {
    const draft = { ...billingDraftFrom(company, undefined), taxIdKind: 'none' as const }
    expect(billingFromDraft(draft).billing).toMatchObject({ taxIdKind: 'none', taxId: '' })
  })

  it("splits a private person's details from the client's billing map", () => {
    const draft = {
      ...emptyBillingDraft(),
      buyerType: 'person' as const,
      legalName: 'Leftover',
      firstName: ' Anna ',
      lastName: 'Nowak',
      street: 'Polna 2',
      postcode: '30-001',
      city: 'Kraków',
      email: 'anna@example.com',
      currency: 'EUR',
    }
    expect(billingFromDraft(draft)).toEqual({
      billing: { buyerType: 'person', country: 'PL', currency: 'EUR' },
      person: {
        firstName: 'Anna',
        lastName: 'Nowak',
        street: 'Polna 2',
        postcode: '30-001',
        city: 'Kraków',
        email: 'anna@example.com',
      },
    })
  })

  it('round-trips through billingDraftFrom', () => {
    const person = { firstName: 'A', lastName: 'B', street: 'S', postcode: 'P', city: 'C', email: '' }
    const stored = billingFromDraft(billingDraftFrom({ buyerType: 'person', country: 'DE', currency: '' }, person))
    expect(stored).toEqual({ billing: { buyerType: 'person', country: 'DE', currency: '' }, person })
    expect(billingFromDraft(billingDraftFrom(company, undefined))).toEqual({ billing: company, person: null })
  })
})

describe('missingInvoiceFields', () => {
  it('asks for billing details when there are none', () => {
    expect(missingInvoiceFields(undefined, undefined)).toEqual(['billingDetails'])
  })

  it('needs nothing more for a complete company, even without a legal name', () => {
    expect(missingInvoiceFields({ ...company, legalName: '' }, undefined)).toEqual([])
  })

  it("needs a company's tax ID unless its kind is none, and a full address", () => {
    expect(missingInvoiceFields({ ...company, taxId: ' ', postcode: '' }, undefined)).toEqual(['taxId', 'address'])
    expect(missingInvoiceFields({ ...company, taxIdKind: 'none', taxId: '' }, undefined)).toEqual([])
  })

  it("needs a person's first and last name and address", () => {
    const billing = { buyerType: 'person' as const, country: 'PL', currency: '' }
    expect(missingInvoiceFields(billing, undefined)).toEqual(['name', 'address'])
    expect(
      missingInvoiceFields(billing, {
        firstName: 'Anna',
        lastName: 'Nowak',
        street: 'Polna 2',
        postcode: '30-001',
        city: 'Kraków',
        email: '',
      }),
    ).toEqual([])
  })

  it('needs a country', () => {
    expect(missingInvoiceFields({ ...company, country: '' }, undefined)).toEqual(['country'])
  })
})

describe('readClientBilling', () => {
  it('reads company and person maps and ignores anything else', () => {
    expect(readClientBilling(company)).toEqual(company)
    expect(readClientBilling({ buyerType: 'person', country: 'DE', currency: 'EUR', extra: 1 })).toEqual({
      buyerType: 'person',
      country: 'DE',
      currency: 'EUR',
    })
    expect(readClientBilling(undefined)).toBeUndefined()
    expect(readClientBilling({ buyerType: 'robot' })).toBeUndefined()
    expect(readClientBilling('company')).toBeUndefined()
  })
})
