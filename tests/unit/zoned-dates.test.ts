import { describe, expect, it } from 'vitest'
import {
  addDays,
  daysInRange,
  isCalendarDay,
  isValidTimeZone,
  startOfWeekDay,
  zonedDateTime,
  zonedDay,
  zonedDayStart,
  zonedInstant,
  zonedRange,
} from '../../shared/zonedDates'

const HOUR = 60 * 60 * 1000

describe('isCalendarDay', () => {
  it('accepts real days and rejects the rest', () => {
    expect(isCalendarDay('2026-02-28')).toBe(true)
    expect(isCalendarDay('2028-02-29')).toBe(true)
    expect(isCalendarDay('2026-02-29')).toBe(false)
    expect(isCalendarDay('2026-13-01')).toBe(false)
    expect(isCalendarDay('2026-1-01')).toBe(false)
    expect(isCalendarDay(20260101)).toBe(false)
  })
})

describe('isValidTimeZone', () => {
  it('knows IANA zones', () => {
    expect(isValidTimeZone('Europe/Warsaw')).toBe(true)
    expect(isValidTimeZone('Mars/Olympus')).toBe(false)
    expect(isValidTimeZone('')).toBe(false)
  })
})

describe('day arithmetic', () => {
  it('adds days across months, years and DST', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01')
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-29', -1)).toBe('2026-03-28')
  })

  it('counts days with both ends included', () => {
    expect(daysInRange('2026-11-01', '2026-11-30')).toBe(30)
    expect(daysInRange('2026-11-01', '2026-11-01')).toBe(1)
    expect(daysInRange('2026-11-02', '2026-11-01')).toBe(0)
    expect(daysInRange('2028-01-01', '2028-12-31')).toBe(366)
  })

  it('finds the start of the week for Monday and Sunday weeks', () => {
    // 2026-11-04 is a Wednesday.
    expect(startOfWeekDay('2026-11-04', 1)).toBe('2026-11-02')
    expect(startOfWeekDay('2026-11-04', 0)).toBe('2026-11-01')
    expect(startOfWeekDay('2026-11-02', 1)).toBe('2026-11-02')
    expect(startOfWeekDay('2026-11-01', 1)).toBe('2026-10-26')
  })
})

describe('zonedDayStart', () => {
  it('finds midnight in zones east and west of UTC', () => {
    expect(new Date(zonedDayStart('2026-11-03', 'Europe/Warsaw')).toISOString()).toBe('2026-11-02T23:00:00.000Z')
    expect(new Date(zonedDayStart('2026-07-03', 'Europe/Warsaw')).toISOString()).toBe('2026-07-02T22:00:00.000Z')
    expect(new Date(zonedDayStart('2026-11-03', 'America/Los_Angeles')).toISOString()).toBe('2026-11-03T08:00:00.000Z')
    expect(new Date(zonedDayStart('2026-11-03', 'Pacific/Kiritimati')).toISOString()).toBe('2026-11-02T10:00:00.000Z')
    expect(new Date(zonedDayStart('2026-11-03', 'Etc/GMT+12')).toISOString()).toBe('2026-11-03T12:00:00.000Z')
    expect(new Date(zonedDayStart('2026-11-03', 'Asia/Kathmandu')).toISOString()).toBe('2026-11-02T18:15:00.000Z')
  })

  it('handles days that start at 01:00 and days a zone skipped', () => {
    // Clocks in Santiago jump from 00:00 to 01:00 on 2026-09-06.
    expect(zonedDateTime(zonedDayStart('2026-09-06', 'America/Santiago'), 'America/Santiago')).toBe('2026-09-06 01:00')
    // Samoa skipped 2011-12-30, so it "starts" when 2011-12-31 does.
    expect(zonedDayStart('2011-12-30', 'Pacific/Apia')).toBe(zonedDayStart('2011-12-31', 'Pacific/Apia'))
  })

  it('makes ranges that cover 23- and 25-hour days', () => {
    const [springStart, springEnd] = zonedRange('2026-03-29', '2026-03-29', 'Europe/Warsaw')
    expect(springEnd - springStart).toBe(23 * HOUR)
    const [autumnStart, autumnEnd] = zonedRange('2026-10-25', '2026-10-25', 'Europe/Warsaw')
    expect(autumnEnd - autumnStart).toBe(25 * HOUR)
  })

  it('agrees with zonedDay on both sides of the boundary', () => {
    const start = zonedDayStart('2026-11-03', 'Europe/Warsaw')
    expect(zonedDay(start, 'Europe/Warsaw')).toBe('2026-11-03')
    expect(zonedDay(start - 1, 'Europe/Warsaw')).toBe('2026-11-02')
  })
})

describe('zonedInstant', () => {
  it('reads wall-clock time in the zone', () => {
    expect(zonedInstant('2026-11-04', '09:30', 'Europe/Warsaw')).toBe(Date.parse('2026-11-04T08:30:00Z'))
    expect(zonedInstant('2026-07-04', '09:30', 'Europe/Warsaw')).toBe(Date.parse('2026-07-04T07:30:00Z'))
    expect(zonedInstant('2026-11-04', '00:00', 'America/New_York')).toBe(Date.parse('2026-11-04T05:00:00Z'))
    expect(zonedInstant('2026-11-04', '23:59', 'UTC')).toBe(Date.parse('2026-11-04T23:59:00Z'))
  })

  it('handles the days DST changes', () => {
    // Clocks in Warsaw go from 02:00 to 03:00 on 29 March 2026, so 02:30 never happens.
    expect(zonedInstant('2026-03-29', '02:30', 'Europe/Warsaw')).toBeNull()
    expect(zonedInstant('2026-03-29', '03:30', 'Europe/Warsaw')).toBe(Date.parse('2026-03-29T01:30:00Z'))
    // 02:30 happens twice on 25 October 2026; either instant shows it.
    const repeated = zonedInstant('2026-10-25', '02:30', 'Europe/Warsaw')
    expect([Date.parse('2026-10-25T00:30:00Z'), Date.parse('2026-10-25T01:30:00Z')]).toContain(repeated)
  })

  it('rejects times and days that are not valid', () => {
    expect(zonedInstant('2026-11-04', '24:00', 'UTC')).toBeNull()
    expect(zonedInstant('2026-11-04', '9:30', 'UTC')).toBeNull()
    expect(zonedInstant('2026-02-30', '09:30', 'UTC')).toBeNull()
  })
})
