// Hourly rates for billable time (the invoicing feature), shared by the web app and Cloud Functions. Pure: no
// Firebase, no i18n.
//
// Rates live in `workspaces/{workspaceId}/rates/{rateId}`, one document per level and target. Money is stored as an
// integer number of minor units (grosz, cents). A rate has no currency of its own: an entry is billed in its
// client's billing currency, or the workspace default currency, and the resolved rate is read in that currency.

/** Where a rate is set, from the least to the most specific. */
export type RateLevel = 'workspace' | 'member' | 'client' | 'project' | 'memberProject'

/**
 * Most specific first: a member's rate on a project beats the project rate, which beats the client rate, which beats
 * the member's default rate, which beats the workspace default.
 */
export const RATE_PRECEDENCE: readonly RateLevel[] = ['memberProject', 'project', 'client', 'member', 'workspace']

/** The document ID of the workspace-level settings: the default currency and the optional default rate. */
export const WORKSPACE_RATE_ID = 'workspace'

/** The largest rate accepted: 1,000,000.00 per hour. Matches firestore.rules. */
export const MAX_RATE_MINOR = 100_000_000

export type RateTarget =
  | { level: 'workspace' }
  | { level: 'client'; clientId: string }
  | { level: 'project'; projectId: string }
  | { level: 'member'; userId: string }
  | { level: 'memberProject'; userId: string; projectId: string }

/** The document ID for a rate target. IDs are deterministic so a target has at most one rate. */
export function rateDocumentId(target: RateTarget): string {
  switch (target.level) {
    case 'workspace':
      return WORKSPACE_RATE_ID
    case 'client':
      return `client_${target.clientId}`
    case 'project':
      return `project_${target.projectId}`
    case 'member':
      return `member_${target.userId}`
    case 'memberProject':
      return `memberProject_${target.userId}_${target.projectId}`
  }
}

/** What decides an entry's rate. */
export type RateContext = { userId: string; clientId: string | null; projectId: string | null }

/** The rate document IDs that may apply to an entry, most specific first, with the level each one stands for. */
export function candidateRateIds(context: RateContext): { id: string; level: RateLevel }[] {
  const candidates: { id: string; level: RateLevel }[] = []
  if (context.projectId) {
    candidates.push({
      id: rateDocumentId({ level: 'memberProject', userId: context.userId, projectId: context.projectId }),
      level: 'memberProject',
    })
    candidates.push({ id: rateDocumentId({ level: 'project', projectId: context.projectId }), level: 'project' })
  }
  if (context.clientId) {
    candidates.push({ id: rateDocumentId({ level: 'client', clientId: context.clientId }), level: 'client' })
  }
  candidates.push({ id: rateDocumentId({ level: 'member', userId: context.userId }), level: 'member' })
  candidates.push({ id: WORKSPACE_RATE_ID, level: 'workspace' })
  return candidates
}

/** A stored rate's `hourlyRateMinor`, or null when the value is missing or not a valid rate. */
export function readRateMinor(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_RATE_MINOR ? value : null
}

/**
 * The rate for an entry: the first candidate, in precedence order, that has a rate. `rates` maps rate document IDs to
 * their `hourlyRateMinor` values; a missing or null value means "not set at this level".
 */
export function resolveRate(
  context: RateContext,
  rates: ReadonlyMap<string, number | null>,
): { hourlyRateMinor: number; level: RateLevel } | null {
  for (const candidate of candidateRateIds(context)) {
    const rate = rates.get(candidate.id)
    if (rate !== undefined && rate !== null) return { hourlyRateMinor: rate, level: candidate.level }
  }
  return null
}

/** An ISO 4217 currency code, or null. */
export function readCurrency(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value) ? value : null
}

/** The currency an entry is billed in: its client's billing currency, otherwise the workspace default. */
export function resolveCurrency(clientCurrency: unknown, workspaceCurrency: unknown): string | null {
  return readCurrency(clientCurrency) ?? readCurrency(workspaceCurrency)
}

/** The amount, in minor units, for `seconds` of work at an hourly rate, rounded half away from zero. */
export function amountMinor(seconds: number, hourlyRateMinor: number): number {
  if (seconds <= 0 || hourlyRateMinor <= 0) return 0
  return Math.round((seconds * hourlyRateMinor) / 3600)
}

/** A rate after a percentage discount, in minor units. `percent` is 0–100. */
export function discountedRate(hourlyRateMinor: number, percent: number): number {
  return Math.round((hourlyRateMinor * (100 - percent)) / 100)
}

/**
 * Parses a rate typed by a person ("150", "150.5", "150,50") into minor units. Returns null for anything else,
 * including more than two decimals, negative numbers and values above the maximum.
 */
export function parseRateInput(input: string): number | null {
  const normalized = input.trim().replace(/\s/g, '').replace(',', '.')
  const match = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(normalized)
  if (!match) return null
  const minor = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'))
  return minor <= MAX_RATE_MINOR ? minor : null
}

/** Minor units as a plain decimal string for a form field: 15050 → "150.50". */
export function rateInputValue(minor: number): string {
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`
}

/** Adds an amount to per-currency totals. */
export function addToTotals(totals: Map<string, number>, currency: string, amount: number): Map<string, number> {
  totals.set(currency, (totals.get(currency) ?? 0) + amount)
  return totals
}
