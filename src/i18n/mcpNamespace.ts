// Strings for the MCP consent page and Connected apps card, in their own `mcp` namespace. Only those lazily loaded
// screens import this module, so the strings stay out of the initial bundle, unlike the main `translation` catalog.
import i18n from 'i18next'
import en from '../locales/mcp/en.json'
import es from '../locales/mcp/es.json'
import pl from '../locales/mcp/pl.json'
import type { AppLanguage } from './languages'

export const MCP_NAMESPACE = 'mcp'

// Typed against the English catalog, so a language or a key missing here fails the type check.
const CATALOGS: Record<AppLanguage, typeof en> = { en, es, pl }

for (const [language, catalog] of Object.entries(CATALOGS)) {
  if (!i18n.hasResourceBundle(language, MCP_NAMESPACE)) i18n.addResourceBundle(language, MCP_NAMESPACE, catalog)
}
