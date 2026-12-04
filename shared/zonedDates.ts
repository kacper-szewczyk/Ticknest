// Calendar days (YYYY-MM-DD) in an explicit IANA time zone, for code that cannot rely on the runtime's local zone,
// such as Cloud Functions reporting in a member's time zone. Pure: no Firebase, no i18n.

const dayFormatters = new Map<string, Intl.DateTimeFormat>()

function dayFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = dayFormatters.get(timeZone)
  if (!formatter) {
    // en-CA formats dates as YYYY-MM-DD, which compares correctly as a string.
    formatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })
    dayFormatters.set(timeZone, formatter)
  }
  return formatter
}

/** Whether `timeZone` is an IANA time zone this runtime knows. */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || timeZone.length === 0 || timeZone.length > 100) return false
  try {
    dayFormatter(timeZone)
    return true
  } catch {
    return false
  }
}

/** The calendar day (YYYY-MM-DD) of `instantMs` in `timeZone`. */
export function zonedDay(instantMs: number, timeZone: string): string {
  return dayFormatter(timeZone).format(new Date(instantMs))
}

function dayParts(day: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!match) return null
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const utc = new Date(Date.UTC(year, month - 1, date))
  // Reject days that roll over, such as 2026-02-30.
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === date
    ? [year, month, date]
    : null
}

/** Whether `day` is a real calendar day written as YYYY-MM-DD. */
export function isCalendarDay(day: unknown): day is string {
  return typeof day === 'string' && dayParts(day) !== null
}

function utcDayMillis(day: string): number {
  const parts = dayParts(day)
  if (!parts) throw new Error(`Not a calendar day: ${day}`)
  return Date.UTC(parts[0], parts[1] - 1, parts[2])
}

const DAY_MS = 24 * 60 * 60 * 1000

/** `day` moved by `days` calendar days. */
export function addDays(day: string, days: number): string {
  return new Date(utcDayMillis(day) + days * DAY_MS).toISOString().slice(0, 10)
}

/** How many calendar days `startDay` to `endDay` covers, counting both; zero or less when the end comes first. */
export function daysInRange(startDay: string, endDay: string): number {
  return Math.round((utcDayMillis(endDay) - utcDayMillis(startDay)) / DAY_MS) + 1
}

/** The first day of the week holding `day`, for weeks starting on `weekStartsOn` (0 = Sunday, as `Date.getDay()`). */
export function startOfWeekDay(day: string, weekStartsOn: number): string {
  const weekday = new Date(utcDayMillis(day)).getUTCDay()
  return addDays(day, -((weekday - weekStartsOn + 7) % 7))
}

// Offsets run from UTC−12 to UTC+14, so a day starts within 16 hours of midnight UTC on the same date.
const OFFSET_WINDOW_MS = 16 * 60 * 60 * 1000

/**
 * The first instant of `day` in `timeZone`. Searched rather than computed from offsets, so days that start at
 * 01:00 because of DST, and days a zone skipped, are handled the same way: a skipped day starts when the next one does.
 */
export function zonedDayStart(day: string, timeZone: string): number {
  const midnightUtc = utcDayMillis(day)
  let before = midnightUtc - OFFSET_WINDOW_MS
  let after = midnightUtc + OFFSET_WINDOW_MS
  while (after - before > 1) {
    const middle = before + Math.floor((after - before) / 2)
    if (zonedDay(middle, timeZone) >= day) after = middle
    else before = middle
  }
  return after
}

const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>()

/** `instantMs` as wall-clock time in `timeZone`, such as `2026-11-03 09:30`. */
export function zonedDateTime(instantMs: number, timeZone: string): string {
  let formatter = dateTimeFormatters.get(timeZone)
  if (!formatter) {
    // sv-SE formats as YYYY-MM-DD HH:mm.
    formatter = new Intl.DateTimeFormat('sv-SE', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    dateTimeFormatters.set(timeZone, formatter)
  }
  return formatter.format(new Date(instantMs))
}

/** The start of `startDay` and the exclusive end of `endDay` in `timeZone`, as epoch milliseconds. */
export function zonedRange(startDay: string, endDay: string, timeZone: string): [number, number] {
  return [zonedDayStart(startDay, timeZone), zonedDayStart(addDays(endDay, 1), timeZone)]
}

function wallClockMillis(instantMs: number, timeZone: string): number {
  const [day, time] = zonedDateTime(instantMs, timeZone).split(' ')
  const [hours, minutes] = time.split(':').map(Number)
  return utcDayMillis(day) + (hours * 60 + minutes) * 60_000
}

/**
 * The instant at which clocks in `timeZone` show `day` at `time` (HH:mm), or `null` when they never do, as in the
 * hour skipped when DST starts. A time that happens twice, when DST ends, resolves to one of the two.
 */
export function zonedInstant(day: string, time: string, timeZone: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time)
  if (!match || !isCalendarDay(day)) return null
  const wall = utcDayMillis(day) + (Number(match[1]) * 60 + Number(match[2])) * 60_000
  let instant = wall
  // Two passes settle the offset, including next to a DST change.
  for (let pass = 0; pass < 2; pass += 1) instant = wall - (wallClockMillis(instant, timeZone) - instant)
  return wallClockMillis(instant, timeZone) === wall ? instant : null
}
