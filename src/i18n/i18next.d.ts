import 'i18next'
import type en from '../locales/en.json'
import type budgetsEn from '../locales/budgets/en.json'
import type mcpEn from '../locales/mcp/en.json'
import type serverErrorsEn from '../locales/serverErrors/en.json'

// Types translation keys from the English catalogs, so `t('missing.key')` fails the type check.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    // `mcp` and `budgets` are registered by src/i18n/mcpNamespace.ts and src/i18n/budgetsNamespace.ts when those
    // lazily loaded screens load; `serverErrors` by src/i18n/serverErrorsNamespace.ts right after start-up.
    resources: {
      translation: typeof en
      mcp: typeof mcpEn
      budgets: typeof budgetsEn
      serverErrors: typeof serverErrorsEn
    }
    returnNull: false
  }
}
