import { calendarT } from '../i18n/calendarNamespace'
import { readableError } from './errors'
import { CalendarError } from './googleCalendar'

/** A message for the user in the active language for a failed calendar connection or request. */
export function calendarErrorMessage(error: unknown): string {
  if (!(error instanceof CalendarError)) return readableError(error)
  const t = calendarT()
  if (error.code === 'popup-closed') return t('errors.popupClosed')
  if (error.code === 'scope-denied') return t('errors.scopeDenied')
  if (error.code === 'auth-expired') return t('errors.authExpired')
  if (error.code === 'unavailable') return t('errors.unavailable')
  return t('errors.requestFailed')
}
