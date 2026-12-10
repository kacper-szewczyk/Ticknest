import { currentLanguage, i18n } from '../i18n'

export function localDayString(date: Date): string {
  const year = date.getFullYear()
  const month = (date.getMonth() + 1).toString().padStart(2, '0')
  const day = date.getDate().toString().padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** Returns the start and the exclusive end of a local day, which is 23 or 25 hours long on DST changes. */
export function localDayBounds(day: string): [Date, Date] {
  const [year, month, date] = day.split('-').map(Number)
  const start = new Date(year, month - 1, date)
  const end = new Date(year, month - 1, date + 1)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new Error(i18n.t('errors.invalidDate'))
  return [start, end]
}

// Noon avoids DST transitions moving a calendar day across midnight.
export function dayDate(day: string): Date {
  return new Date(`${day}T12:00:00`)
}

export function startOfWeekString(day: string, weekStartsOn: number): string {
  const date = dayDate(day)
  const offset = (date.getDay() - weekStartsOn + 7) % 7
  date.setDate(date.getDate() - offset)
  return localDayString(date)
}

export function shiftDayString(day: string, days: number): string {
  const date = dayDate(day)
  date.setDate(date.getDate() + days)
  return localDayString(date)
}

/**
 * The week starting on `startDay`, as a date range in `locale` ("October 12 – 18, 2026", "12–18 października 2026").
 * The month is spelled out when the week stays in one month and abbreviated when it spans two.
 */
export function formatWeekLabel(startDay: string, locale: string): string {
  const start = dayDate(startDay)
  const end = new Date(start)
  end.setDate(end.getDate() + 6)
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()
  const format = new Intl.DateTimeFormat(locale, {
    month: sameMonth ? 'long' : 'short',
    day: 'numeric',
    year: 'numeric',
  })
  return format.formatRange(start, end)
}

export function localDateTimeValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 16)
}

export function dateTimeForDay(day: string, hour: number): string {
  return `${day}T${hour.toString().padStart(2, '0')}:00`
}

export function formatElapsed(seconds: number): string {
  const hours = Math.floor(seconds / 3600)
    .toString()
    .padStart(2, '0')
  const minutes = Math.floor((seconds % 3600) / 60)
    .toString()
    .padStart(2, '0')
  const remainder = (seconds % 60).toString().padStart(2, '0')
  return `${hours}:${minutes}:${remainder}`
}

/** The week starts a workspace can be created with: Sunday (0) or Monday (1), as in `Date.getDay()`. */
export type WeekStart = 0 | 1

type LocaleWithWeekInfo = Intl.Locale & {
  getWeekInfo?: () => { firstDay: number }
  weekInfo?: { firstDay: number }
}

/**
 * The week start the locale uses, as a default for new workspaces. Intl reports the first day as 1–7
 * (Monday–Sunday); locales starting on another day, and browsers without week info, get Monday.
 */
export function localeWeekStart(locale: string): WeekStart {
  try {
    const info = new Intl.Locale(locale) as LocaleWithWeekInfo
    // Newer engines expose getWeekInfo(); older Chrome and Safari expose the weekInfo getter.
    const firstDay = (info.getWeekInfo?.() ?? info.weekInfo)?.firstDay
    return firstDay === 7 ? 0 : 1
  } catch {
    return 1
  }
}

const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

/** The weekday's name in a language (`Mon` / `Monday` in English), from `Intl`. */
export function weekdayName(
  weekday: (typeof WEEKDAY_KEYS)[number],
  width: 'short' | 'long',
  language: string = currentLanguage(),
): string {
  // 1 January 2024 was a Monday, so it starts a week in WEEKDAY_KEYS order.
  const date = new Date(Date.UTC(2024, 0, 1 + WEEKDAY_KEYS.indexOf(weekday)))
  return new Intl.DateTimeFormat(language, { weekday: width, timeZone: 'UTC' }).format(date)
}
