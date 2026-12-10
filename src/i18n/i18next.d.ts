import 'i18next'
import type en from '../locales/en.json'
import type budgetsEn from '../locales/budgets/en.json'
import type calendarEn from '../locales/calendar/en.json'
import type mcpEn from '../locales/mcp/en.json'

// Types translation keys from the English catalogs, so `t('missing.key')` fails the type check.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    // `mcp` and `budgets` are registered by src/i18n/mcpNamespace.ts and src/i18n/budgetsNamespace.ts when those
    // lazily loaded screens load.
    resources: { translation: typeof en; mcp: typeof mcpEn; budgets: typeof budgetsEn; calendar: typeof calendarEn }
    returnNull: false
  }
}
