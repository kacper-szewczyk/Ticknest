// Messages for the reasons Cloud Functions send with expected failures (functions/src/errorMessages.ts), in their own
// `serverErrors` namespace. ./index loads this module right after start-up, so the strings stay out of the initial
// bundle. Until it has loaded, readableError shows the English message the function sent, which is the same text.
// From ./index, not i18next, so the instance is initialised first.
import { i18n } from './index'
import en from '../locales/serverErrors/en.json'
import es from '../locales/serverErrors/es.json'
import pl from '../locales/serverErrors/pl.json'
import type { AppLanguage } from './languages'

export const SERVER_ERRORS_NAMESPACE = 'serverErrors'

// Typed against the English catalog, so a language or a key missing here fails the type check.
const CATALOGS: Record<AppLanguage, typeof en> = { en, es, pl }

for (const [language, catalog] of Object.entries(CATALOGS)) {
  if (!i18n.hasResourceBundle(language, SERVER_ERRORS_NAMESPACE)) {
    i18n.addResourceBundle(language, SERVER_ERRORS_NAMESPACE, catalog)
  }
}
