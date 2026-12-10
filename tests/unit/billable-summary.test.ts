import { Timestamp } from 'firebase/firestore'
import { afterEach, describe, expect, it } from 'vitest'
import { changeAppLanguage } from '../../src/i18n'
import type { EntryAmount } from '../../src/lib/amounts'
import {
  billableSummaryCsv,
  billableSummaryFileName,
  buildBillableSummary,
  summaryEntries,
  type SummaryEntry,
} from '../../src/lib/billableSummary'
import type { TimeEntry } from '../../src/lib/timeEntries'

const NAMES = { single: 'Services', noProject: 'Other work' }
const PERIOD = { startDay: '2026-11-01', endDay: '2026-11-30' }

function entry(overrides: Partial<SummaryEntry> = {}): SummaryEntry {
  return {
    id: 'e1',
    projectId: 'p1',
    projectName: 'Website',
    taskId: 't1',
    taskName: 'Design',
    durationSeconds: 3600,
    hourlyRateMinor: 15000,
    currency: 'PLN',
    ...overrides,
  }
}

function timeEntry(id: string, minutes: number, overrides: Partial<TimeEntry> = {}): TimeEntry {
  const start = new Date('2026-11-10T09:00:00Z')
  return {
    id,
    userId: 'alice',
    description: '',
    clientName: 'Acme',
    projectName: 'Website',
    taskName: null,
    clientId: 'c1',
    projectId: 'p1',
    taskId: null,
    billable: true,
    startAt: Timestamp.fromDate(start),
    endAt: Timestamp.fromDate(new Date(start.getTime() + minutes * 60_000)),
    ...overrides,
  }
}

afterEach(async () => {
  await changeAppLanguage('en')
})

describe('summaryEntries', () => {
  it('keeps completed billable entries with an amount and counts billable ones without', () => {
    const amounts = new Map<string, EntryAmount>([
      ['a', { amountMinor: 15000, currency: 'PLN', hourlyRateMinor: 15000 }],
      ['running', { amountMinor: 100, currency: 'PLN', hourlyRateMinor: 15000 }],
    ])
    const result = summaryEntries(
      [
        timeEntry('a', 60),
        timeEntry('no-amount', 30),
        timeEntry('not-billable', 30, { billable: false }),
        timeEntry('running', 30, { endAt: null }),
      ],
      amounts,
    )
    expect(result.entries).toEqual([
      {
        id: 'a',
        projectId: 'p1',
        projectName: 'Website',
        taskId: null,
        taskName: '',
        durationSeconds: 3600,
        hourlyRateMinor: 15000,
        currency: 'PLN',
      },
    ])
    expect(result.withoutAmount).toBe(1)
  })
})

describe('buildBillableSummary', () => {
  it('groups like an invoice, split by rate, with hours rounded per line', () => {
    const summary = buildBillableSummary(
      [
        entry({ id: 'a', durationSeconds: 4800 }), // 1 h 20 min
        entry({ id: 'b', taskId: 't2', taskName: 'Build', durationSeconds: 1800 }),
        entry({ id: 'c', durationSeconds: 3600, hourlyRateMinor: 20000 }),
      ],
      'project',
      NAMES,
    )
    expect(summary.entryCount).toBe(3)
    expect(summary.groups).toHaveLength(1)
    const [group] = summary.groups
    expect(
      group!.lines.map((line) => [line.name, line.quantityHundredths, line.priceNetMinor, line.totalNetMinor]),
    ).toEqual([
      ['Website', 183, 15000, 27450],
      ['Website', 100, 20000, 20000],
    ])
    expect(group!.quantityHundredths).toBe(283)
    expect(group!.totalMinor).toBe(47450)
  })

  it('names lines per project and task, and puts entries without a project under the fallback name', () => {
    const summary = buildBillableSummary(
      [entry({ id: 'a' }), entry({ id: 'b', projectId: null, projectName: '', taskId: null, taskName: '' })],
      'projectTask',
      NAMES,
    )
    expect(summary.groups[0]!.lines.map((line) => line.name)).toEqual(['Other work', 'Website – Design'])
  })

  it('keeps one group per currency, sorted by code', () => {
    const summary = buildBillableSummary(
      [entry({ id: 'a', currency: 'PLN' }), entry({ id: 'b', currency: 'EUR', hourlyRateMinor: 5000 })],
      'single',
      NAMES,
      2,
    )
    expect(summary.groups.map((group) => [group.currency, group.totalMinor])).toEqual([
      ['EUR', 5000],
      ['PLN', 15000],
    ])
    expect(summary.groups[0]!.lines[0]!.name).toBe('Services')
    expect(summary.withoutAmount).toBe(2)
  })

  it('leaves out lines that round to zero hours', () => {
    const summary = buildBillableSummary([entry({ durationSeconds: 10 })], 'project', NAMES)
    expect(summary.groups).toEqual([])
    expect(summary.entryCount).toBe(0)
  })
})

describe('billableSummaryCsv', () => {
  const summary = buildBillableSummary(
    [entry({ id: 'a', durationSeconds: 4800 }), entry({ id: 'b', currency: 'EUR', hourlyRateMinor: 5000 })],
    'project',
    NAMES,
  )

  it('writes the billing details, the lines and a total per currency', () => {
    const csv = billableSummaryCsv(
      summary,
      {
        name: 'Acme',
        billing: {
          buyerType: 'company',
          legalName: 'Acme, Sp. z o.o.',
          taxIdKind: 'nip',
          taxId: '5260250274',
          street: 'Prosta 1',
          postcode: '00-001',
          city: 'Warszawa',
          country: 'PL',
          email: 'billing@acme.example',
          currency: 'PLN',
        },
      },
      PERIOD,
    )
    expect(csv.startsWith('﻿')).toBe(true)
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Client,Acme',
      'Buyer,"Acme, Sp. z o.o."',
      'Tax ID,5260250274',
      'Address,"Prosta 1, 00-001 Warszawa"',
      'Country,PL',
      'Email,billing@acme.example',
      'Period,2026-11-01 – 2026-11-30',
      '',
      'Line,Hours,Hourly rate,Currency,Amount',
      'Website,1.00,50.00,EUR,50.00',
      'Website,1.33,150.00,PLN,199.50',
      'Total,1.00,,EUR,50.00',
      'Total,1.33,,PLN,199.50',
      '',
    ])
  })

  it('names a private person and lists only the details that are filled in', () => {
    const csv = billableSummaryCsv(
      summary,
      {
        name: 'Maple',
        billing: { buyerType: 'person', country: 'DE', currency: '' },
        person: { firstName: 'Anna', lastName: 'Nowak', street: '', postcode: '10115', city: 'Berlin', email: '' },
      },
      PERIOD,
    )
    expect(csv.split('\r\n').slice(0, 5)).toEqual([
      '﻿Client,Maple',
      'Buyer,Anna Nowak',
      'Address,10115 Berlin',
      'Country,DE',
      'Period,2026-11-01 – 2026-11-30',
    ])
  })

  it('has only the client and period without billing details, and translates labels', async () => {
    await changeAppLanguage('pl')
    const csv = billableSummaryCsv(buildBillableSummary([], 'project', NAMES), { name: 'Acme' }, PERIOD)
    expect(csv.slice(1).split('\r\n')).toEqual([
      'Klient,Acme',
      'Okres,2026-11-01 – 2026-11-30',
      '',
      'Pozycja,Godziny,Stawka godzinowa,Waluta,Kwota',
      '',
    ])
  })
})

describe('billableSummaryFileName', () => {
  it('turns the client name into a safe file-name part', () => {
    expect(billableSummaryFileName('Łódź Café / Sp. z o.o.', '2026-11-01', '2026-11-30')).toBe(
      'tickness-billable-summary-lodz-cafe-sp-z-o-o-2026-11-01-to-2026-11-30.csv',
    )
    expect(billableSummaryFileName('***', '2026-11-01', '2026-11-30')).toBe(
      'tickness-billable-summary-2026-11-01-to-2026-11-30.csv',
    )
  })
})
