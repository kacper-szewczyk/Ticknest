import { describe, expect, it } from 'vitest'
import {
  amountMinor,
  candidateRateIds,
  discountedRate,
  parseRateInput,
  rateDocumentId,
  rateInputValue,
  readRateMinor,
  resolveCurrency,
  resolveRate,
} from '../../shared/billableRates'

const context = { userId: 'u1', clientId: 'c1', projectId: 'p1' }

describe('rate resolution', () => {
  it('builds deterministic document IDs per target', () => {
    expect(rateDocumentId({ level: 'workspace' })).toBe('workspace')
    expect(rateDocumentId({ level: 'client', clientId: 'c1' })).toBe('client_c1')
    expect(rateDocumentId({ level: 'project', projectId: 'p1' })).toBe('project_p1')
    expect(rateDocumentId({ level: 'member', userId: 'u1' })).toBe('member_u1')
    expect(rateDocumentId({ level: 'memberProject', userId: 'u1', projectId: 'p1' })).toBe('memberProject_u1_p1')
  })

  it('orders candidates member-on-project > project > client > member > workspace', () => {
    expect(candidateRateIds(context).map((candidate) => candidate.level)).toEqual([
      'memberProject',
      'project',
      'client',
      'member',
      'workspace',
    ])
  })

  it('skips project and client levels when the entry has none', () => {
    expect(candidateRateIds({ userId: 'u1', clientId: null, projectId: null }).map((c) => c.level)).toEqual([
      'member',
      'workspace',
    ])
  })

  it('picks the most specific rate that is set', () => {
    const rates = new Map<string, number | null>([
      ['workspace', 10000],
      ['member_u1', 12000],
      ['client_c1', 15000],
      ['project_p1', null],
    ])
    expect(resolveRate(context, rates)).toEqual({ hourlyRateMinor: 15000, level: 'client' })
    rates.set('memberProject_u1_p1', 20000)
    expect(resolveRate(context, rates)).toEqual({ hourlyRateMinor: 20000, level: 'memberProject' })
  })

  it('uses the member rate when neither client nor project has one', () => {
    const rates = new Map<string, number | null>([
      ['workspace', 10000],
      ['member_u1', 12000],
    ])
    expect(resolveRate(context, rates)).toEqual({ hourlyRateMinor: 12000, level: 'member' })
  })

  it('accepts a zero rate as set', () => {
    expect(resolveRate(context, new Map([['project_p1', 0]]))).toEqual({ hourlyRateMinor: 0, level: 'project' })
  })

  it('returns null without any rate', () => {
    expect(resolveRate(context, new Map())).toBeNull()
  })

  it('reads only valid stored rates', () => {
    expect(readRateMinor(15000)).toBe(15000)
    expect(readRateMinor(1.5)).toBeNull()
    expect(readRateMinor(-1)).toBeNull()
    expect(readRateMinor('100')).toBeNull()
    expect(readRateMinor(100_000_001)).toBeNull()
  })
})

describe('currency', () => {
  it('prefers the client currency, then the workspace default', () => {
    expect(resolveCurrency('EUR', 'PLN')).toBe('EUR')
    expect(resolveCurrency('', 'PLN')).toBe('PLN')
    expect(resolveCurrency(undefined, 'PLN')).toBe('PLN')
    expect(resolveCurrency('eur', undefined)).toBeNull()
  })
})

describe('amounts', () => {
  it('multiplies seconds by the hourly rate and rounds to minor units', () => {
    expect(amountMinor(3600, 15000)).toBe(15000)
    expect(amountMinor(5400, 15000)).toBe(22500)
    expect(amountMinor(1, 10000)).toBe(3)
    expect(amountMinor(0, 10000)).toBe(0)
  })

  it('applies a percentage discount to the rate', () => {
    expect(discountedRate(15000, 10)).toBe(13500)
    expect(discountedRate(15000, 100)).toBe(0)
    expect(discountedRate(15000, 0)).toBe(15000)
    expect(discountedRate(999, 33)).toBe(669)
  })
})

describe('rate input', () => {
  it('parses whole and decimal amounts, with a dot or a comma', () => {
    expect(parseRateInput('150')).toBe(15000)
    expect(parseRateInput('150.5')).toBe(15050)
    expect(parseRateInput('150,05')).toBe(15005)
    expect(parseRateInput(' 1 200 ')).toBe(120000)
    expect(parseRateInput('0')).toBe(0)
  })

  it('rejects invalid input', () => {
    for (const value of ['', 'abc', '-5', '1.234', '1e3', '10000000.00']) expect(parseRateInput(value)).toBeNull()
  })

  it('formats minor units back for a form field', () => {
    expect(rateInputValue(15050)).toBe('150.50')
    expect(rateInputValue(5)).toBe('0.05')
  })
})
