// Strings for Google Calendar suggestions, in their own `calendar` namespace. Only the lazily loaded calendar panel,
// suggestions and their error helper import this module, so the strings stay out of the initial bundle, like the
// `budgets` namespace. From ./index, not i18next, so the instance is initialised first.
import { i18n } from './index'
import en from '../locales/calendar/en.json'
import es from '../locales/calendar/es.json'
import pl from '../locales/calendar/pl.json'
import type { AppLanguage } from './languages'

export const CALENDAR_NAMESPACE = 'calendar'

// Typed against the English catalog, so a language or a key missing here fails the type check.
const CATALOGS: Record<AppLanguage, typeof en> = { en, es, pl }

for (const [language, catalog] of Object.entries(CATALOGS)) {
  if (!i18n.hasResourceBundle(language, CALENDAR_NAMESPACE)) {
    i18n.addResourceBundle(language, CALENDAR_NAMESPACE, catalog)
  }
}

/** The `calendar` translate function in the active language, for helpers outside components. */
export function calendarT() {
  return i18n.getFixedT(null, CALENDAR_NAMESPACE)
}
