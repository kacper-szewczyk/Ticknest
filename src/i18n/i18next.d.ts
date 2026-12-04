import 'i18next'
import type en from '../locales/en.json'
import type mcpEn from '../locales/mcp/en.json'

// Types translation keys from the English catalogs, so `t('missing.key')` fails the type check.
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation'
    // `mcp` is registered by src/i18n/mcpNamespace.ts when the MCP screens load.
    resources: { translation: typeof en; mcp: typeof mcpEn }
    returnNull: false
  }
}
