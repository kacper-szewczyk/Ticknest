// Strings for the budget screens, in their own `budgets` namespace. Only those lazily loaded screens and the budget
// helpers import this module, so the strings stay out of the initial bundle, like the `mcp` namespace.
// From ./index, not i18next, so the instance is initialised first: budget helpers can load before any component.
import { i18n } from './index'
import en from '../locales/budgets/en.json'
import es from '../locales/budgets/es.json'
import pl from '../locales/budgets/pl.json'
import type { AppLanguage } from './languages'

export const BUDGETS_NAMESPACE = 'budgets'

// Typed against the English catalog, so a language or a key missing here fails the type check.
const CATALOGS: Record<AppLanguage, typeof en> = { en, es, pl }

for (const [language, catalog] of Object.entries(CATALOGS)) {
  if (!i18n.hasResourceBundle(language, BUDGETS_NAMESPACE)) {
    i18n.addResourceBundle(language, BUDGETS_NAMESPACE, catalog)
  }
}

/** The `budgets` translate function in the active language, for helpers outside components. */
export function budgetsT() {
  return i18n.getFixedT(null, BUDGETS_NAMESPACE)
}
