import { useMemo } from 'react'
import { useAppLanguage } from './i18n'
import { currencyCodes, displayName } from './lib/clientBilling'

const CURRENCY_CODES = currencyCodes()

/** Options sorted by their name in the UI language, labelled "Name (CODE)". */
export function useCodeOptions(codes: readonly string[], type: 'region' | 'currency') {
  const language = useAppLanguage()
  return useMemo(
    () =>
      codes
        .map((code) => {
          const name = displayName(code, type, language)
          return { code, label: name === code ? code : `${name} (${code})` }
        })
        .sort((a, b) => a.label.localeCompare(b.label, language)),
    [codes, type, language],
  )
}

/** Every currency the browser knows, labelled "Name (CODE)" in the UI language. */
export function useCurrencyOptions() {
  return useCodeOptions(CURRENCY_CODES, 'currency')
}
