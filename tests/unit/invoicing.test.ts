import { describe, expect, it } from 'vitest'
import {
  type InvoiceableEntry,
  buildInvoiceLines,
  fakturowniaBuyer,
  hoursHundredths,
  invoiceTotalMinor,
  invoicedEntryStatus,
  lineGrossMinor,
  lineKey,
  lineTotalMinor,
  normalizeSubdomain,
  quantityText,
} from '../../shared/invoicing'

const NAMES = { single: 'Services', noProject: 'Other work' }

function entry(overrides: Partial<InvoiceableEntry> & { id: string }): InvoiceableEntry {
  return {
    projectId: 'site',
    projectName: 'Website',
    taskId: null,
    taskName: '',
    durationSeconds: 3600,
    hourlyRateMinor: 15000,
    ...overrides,
  }
}

describe('invoice quantities', () => {
  it('rounds seconds to hundredths of an hour', () => {
    expect(hoursHundredths(3600)).toBe(100)
    expect(hoursHundredths(80 * 60)).toBe(133)
    expect(hoursHundredths(18)).toBe(1)
    expect(hoursHundredths(17)).toBe(0)
  })

  it('formats quantities and amounts as decimals', () => {
    expect(quantityText(133)).toBe('1.33')
    expect(quantityText(5)).toBe('0.05')
    expect(quantityText(-250)).toBe('-2.50')
  })

  it('computes a line total from the rounded quantity, also for negative corrections', () => {
    expect(lineTotalMinor(133, 15000)).toBe(19950)
    expect(lineTotalMinor(133, 12345)).toBe(16419)
    expect(lineTotalMinor(-133, 12345)).toBe(-16419)
  })

  it('adds VAT rounded to the minor unit, none for exempt and not-subject lines', () => {
    expect(lineGrossMinor(52500, '23')).toBe(64575)
    expect(lineGrossMinor(16419, '23')).toBe(20195)
    expect(lineGrossMinor(-16419, '23')).toBe(-20195)
    expect(lineGrossMinor(10001, '8')).toBe(10801)
    expect(lineGrossMinor(10000, '0')).toBe(10000)
    expect(lineGrossMinor(10000, 'zw')).toBe(10000)
    expect(lineGrossMinor(10000, 'np')).toBe(10000)
  })

  it('gives a gross total that rounds back to the same net total', () => {
    for (const tax of ['23', '8', '5'] as const) {
      const rate = 1 + Number(tax) / 100
      for (let net = 1; net < 20000; net += 7) {
        expect(Math.round(lineGrossMinor(net, tax) / rate)).toBe(net)
      }
    }
  })
})

describe('buildInvoiceLines', () => {
  const entries = [
    entry({ id: 'a', durationSeconds: 1800 }),
    entry({ id: 'b', durationSeconds: 1800, taskId: 'design', taskName: 'Design' }),
    entry({ id: 'c', durationSeconds: 3600, hourlyRateMinor: 20000 }),
    entry({ id: 'd', projectId: null, projectName: '', durationSeconds: 7200 }),
  ]

  it('groups by project and rate, sorted by name and price', () => {
    const lines = buildInvoiceLines(entries, 'project', NAMES)
    expect(
      lines.map(({ name, quantityHundredths, priceNetMinor, entryIds }) => [
        name,
        quantityHundredths,
        priceNetMinor,
        entryIds,
      ]),
    ).toEqual([
      ['Other work', 200, 15000, ['d']],
      ['Website', 100, 15000, ['a', 'b']],
      ['Website', 100, 20000, ['c']],
    ])
    expect(invoiceTotalMinor(lines)).toBe(30000 + 15000 + 20000)
  })

  it('groups by project and task', () => {
    const names = buildInvoiceLines(entries, 'projectTask', NAMES).map((line) => line.name)
    expect(names).toEqual(['Other work', 'Website', 'Website', 'Website – Design'])
  })

  it('puts everything on one named line per rate', () => {
    const lines = buildInvoiceLines(entries, 'single', NAMES)
    expect(lines.map((line) => [line.name, line.quantityHundredths, line.priceNetMinor])).toEqual([
      ['Services', 300, 15000],
      ['Services', 100, 20000],
    ])
  })

  it('rounds the line sum, not each entry', () => {
    const lines = buildInvoiceLines(
      [entry({ id: 'a', durationSeconds: 20 }), entry({ id: 'b', durationSeconds: 20 })],
      'project',
      NAMES,
    )
    expect(lines[0].quantityHundredths).toBe(1)
  })

  it('includes the rate in the line key', () => {
    expect(lineKey(entry({ id: 'a' }), 'project')).not.toBe(lineKey(entry({ id: 'a', hourlyRateMinor: 1 }), 'project'))
    expect(lineKey(entry({ id: 'a', taskId: 'x' }), 'project')).toBe(lineKey(entry({ id: 'a' }), 'project'))
    expect(lineKey(entry({ id: 'a', taskId: 'x' }), 'projectTask')).not.toBe(lineKey(entry({ id: 'a' }), 'projectTask'))
  })
})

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

describe('invoicedEntryStatus', () => {
  it('is ok while the entry matches what was billed', () => {
    expect(invoicedEntryStatus(3600, { belongs: true, durationSeconds: 3600 }, null)).toBe('ok')
  })

  it('flags a different duration or an entry that left its line', () => {
    expect(invoicedEntryStatus(3600, { belongs: true, durationSeconds: 1800 }, null)).toBe('changed')
    expect(invoicedEntryStatus(3600, { belongs: false, durationSeconds: 3600 }, null)).toBe('changed')
  })

  it('keeps an ignored change ignored until the entry changes again', () => {
    const ignored = { belongs: true, durationSeconds: 1800 }
    expect(invoicedEntryStatus(3600, { belongs: true, durationSeconds: 1800 }, ignored)).toBe('ignored')
    expect(invoicedEntryStatus(3600, { belongs: true, durationSeconds: 900 }, ignored)).toBe('changed')
    expect(invoicedEntryStatus(3600, { belongs: true, durationSeconds: 3600 }, ignored)).toBe('ok')
  })
})
