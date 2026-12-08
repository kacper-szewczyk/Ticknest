// Entry amounts for display (the invoicing feature). No Firebase here, so reports and tests can use it freely.
import { addToTotals } from '../../shared/billableRates'

/** The stored amount of one entry. */
export type EntryAmount = { amountMinor: number; currency: string; hourlyRateMinor: number }

/** Per-currency totals of the given entries' amounts, sorted by currency code. */
export function amountTotals(
  entryIds: Iterable<string>,
  amounts: ReadonlyMap<string, EntryAmount>,
): { currency: string; amountMinor: number }[] {
  const totals = new Map<string, number>()
  for (const id of entryIds) {
    const amount = amounts.get(id)
    if (amount) addToTotals(totals, amount.currency, amount.amountMinor)
  }
  return [...totals.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amountMinor]) => ({ currency, amountMinor }))
}

/** An amount in minor units, formatted for display: 15050 PLN → "150,50 zł" in Polish. */
export function formatMoney(amountMinor: number, currency: string, language: string): string {
  try {
    return new Intl.NumberFormat(language, { style: 'currency', currency }).format(amountMinor / 100)
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${currency}`
  }
}
