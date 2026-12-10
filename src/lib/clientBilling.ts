/**
 * Billing details of a client, behind the `invoicing` feature flag. A company's details are stored in the `billing`
 * map of its client document, which every member can read, since company names, tax IDs and addresses are public
 * records. A private person's name, address and email are personal data, so they live in
 * `clientPersonBilling/{clientId}`, which only owners and managers can read; the client's `billing` map then holds only
 * the buyer type, country and currency.
 */

import {
  type BuyerType,
  type ClientBilling,
  type MissingInvoiceField,
  type PersonBillingDetails,
  type TaxIdKind,
  missingInvoiceFields,
} from '../../shared/clientBilling'

export type {
  BuyerType,
  ClientBilling,
  CompanyBilling,
  MissingInvoiceField,
  PersonBilling,
  PersonBillingDetails,
  TaxIdKind,
} from '../../shared/clientBilling'
export {
  TAX_ID_KINDS,
  missingInvoiceFields,
  readClientBilling,
  readPersonBillingDetails,
} from '../../shared/clientBilling'

/** Field limits, matching the bounded strings in `firestore.rules`. */
export const BILLING_LIMITS = {
  legalName: 200,
  personName: 100,
  taxId: 32,
  street: 200,
  postcode: 16,
  city: 100,
  email: 254,
} as const

export const DEFAULT_BILLING_COUNTRY = 'PL'

/** The form's state: every field as typed, whichever buyer type is chosen, so switching type keeps what was typed. */
export type BillingDraft = {
  buyerType: BuyerType
  legalName: string
  taxIdKind: TaxIdKind
  taxId: string
  firstName: string
  lastName: string
  street: string
  postcode: string
  city: string
  country: string
  email: string
  currency: string
}

export function emptyBillingDraft(): BillingDraft {
  return {
    buyerType: 'company',
    legalName: '',
    taxIdKind: 'nip',
    taxId: '',
    firstName: '',
    lastName: '',
    street: '',
    postcode: '',
    city: '',
    country: DEFAULT_BILLING_COUNTRY,
    email: '',
    currency: '',
  }
}

export function billingDraftFrom(billing: ClientBilling, person: PersonBillingDetails | undefined): BillingDraft {
  const draft = { ...emptyBillingDraft(), country: billing.country, currency: billing.currency }
  if (billing.buyerType === 'company') {
    const { buyerType: _buyerType, ...company } = billing
    return { ...draft, ...company }
  }
  return { ...draft, buyerType: 'person', ...person }
}

/** Polish NIP: ten digits, the last a mod-11 checksum. Spaces, dashes and a `PL` prefix are allowed. */
export function isValidNip(value: string): boolean {
  const digits = normalizeNip(value)
  if (!/^\d{10}$/.test(digits)) return false
  const weights = [6, 5, 7, 2, 3, 4, 5, 6, 7]
  const sum = weights.reduce((total, weight, index) => total + weight * Number(digits[index]), 0)
  // A remainder of 10 matches no digit, so such numbers are never issued.
  return sum % 11 === Number(digits[9])
}

function normalizeNip(value: string): string {
  return value.replace(/[\s-]/g, '').replace(/^PL/i, '')
}

/** The prefixes of EU VAT numbers (VIES): Greece uses EL, and XI is Northern Ireland. */
export const EU_VAT_PREFIXES: readonly string[] = [
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES', 'FI', 'FR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV',
  'MT', 'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'XI',
] // prettier-ignore

function normalizeEuVat(value: string): string {
  return value.replace(/[\s.-]/g, '').toUpperCase()
}

/** An EU VAT number: a VIES country prefix and 2 to 12 letters or digits. The national checksums are not checked. */
export function isValidEuVat(value: string): boolean {
  const vat = normalizeEuVat(value)
  return EU_VAT_PREFIXES.includes(vat.slice(0, 2)) && /^[A-Z0-9]{2,12}$/.test(vat.slice(2))
}

// A pragmatic check that catches typos; the invoicing tool does the real delivery.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export type BillingField = 'taxId' | 'email' | 'country' | 'currency'
/** A translation key under `clientBilling.errors` for each field that is wrong. */
export type BillingErrors = Partial<Record<BillingField, 'nip' | 'euVat' | 'email' | 'country' | 'currency'>>

/** Format errors only: empty fields are allowed, and {@link missingInvoiceFields} lists what an invoice still needs. */
export function validateBillingDraft(draft: BillingDraft): BillingErrors {
  const errors: BillingErrors = {}
  const taxId = draft.taxId.trim()
  if (draft.buyerType === 'company' && taxId) {
    if (draft.taxIdKind === 'nip' && !isValidNip(taxId)) errors.taxId = 'nip'
    if (draft.taxIdKind === 'euVat' && !isValidEuVat(taxId)) errors.taxId = 'euVat'
  }
  if (draft.email.trim() && !EMAIL_PATTERN.test(draft.email.trim())) errors.email = 'email'
  if (!/^[A-Z]{2}$/.test(draft.country)) errors.country = 'country'
  if (draft.currency && !/^[A-Z]{3}$/.test(draft.currency)) errors.currency = 'currency'
  return errors
}

/** What to store for a valid draft: the client's `billing` map, and a private person's details. */
export function billingFromDraft(draft: BillingDraft): { billing: ClientBilling; person: PersonBillingDetails | null } {
  const address = {
    street: draft.street.trim(),
    postcode: draft.postcode.trim(),
    city: draft.city.trim(),
    email: draft.email.trim(),
  }
  if (draft.buyerType === 'person') {
    return {
      billing: { buyerType: 'person', country: draft.country, currency: draft.currency },
      person: { firstName: draft.firstName.trim(), lastName: draft.lastName.trim(), ...address },
    }
  }
  const taxIdKind = draft.taxIdKind
  const taxId =
    taxIdKind === 'none'
      ? ''
      : taxIdKind === 'nip'
        ? normalizeNip(draft.taxId.trim())
        : taxIdKind === 'euVat'
          ? normalizeEuVat(draft.taxId)
          : draft.taxId.trim()
  return {
    billing: {
      buyerType: 'company',
      legalName: draft.legalName.trim(),
      taxIdKind,
      taxId,
      ...address,
      country: draft.country,
      currency: draft.currency,
    },
    person: null,
  }
}

/** ISO 3166-1 alpha-2 country codes. */
export const COUNTRY_CODES: readonly string[] = [
  'AD', 'AE', 'AF', 'AG', 'AI', 'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', 'AW', 'AX', 'AZ', 'BA', 'BB', 'BD',
  'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BL', 'BM', 'BN', 'BO', 'BQ', 'BR', 'BS', 'BT', 'BV', 'BW', 'BY', 'BZ', 'CA',
  'CC', 'CD', 'CF', 'CG', 'CH', 'CI', 'CK', 'CL', 'CM', 'CN', 'CO', 'CR', 'CU', 'CV', 'CW', 'CX', 'CY', 'CZ', 'DE',
  'DJ', 'DK', 'DM', 'DO', 'DZ', 'EC', 'EE', 'EG', 'EH', 'ER', 'ES', 'ET', 'FI', 'FJ', 'FK', 'FM', 'FO', 'FR', 'GA',
  'GB', 'GD', 'GE', 'GF', 'GG', 'GH', 'GI', 'GL', 'GM', 'GN', 'GP', 'GQ', 'GR', 'GS', 'GT', 'GU', 'GW', 'GY', 'HK',
  'HM', 'HN', 'HR', 'HT', 'HU', 'ID', 'IE', 'IL', 'IM', 'IN', 'IO', 'IQ', 'IR', 'IS', 'IT', 'JE', 'JM', 'JO', 'JP',
  'KE', 'KG', 'KH', 'KI', 'KM', 'KN', 'KP', 'KR', 'KW', 'KY', 'KZ', 'LA', 'LB', 'LC', 'LI', 'LK', 'LR', 'LS', 'LT',
  'LU', 'LV', 'LY', 'MA', 'MC', 'MD', 'ME', 'MF', 'MG', 'MH', 'MK', 'ML', 'MM', 'MN', 'MO', 'MP', 'MQ', 'MR', 'MS',
  'MT', 'MU', 'MV', 'MW', 'MX', 'MY', 'MZ', 'NA', 'NC', 'NE', 'NF', 'NG', 'NI', 'NL', 'NO', 'NP', 'NR', 'NU', 'NZ',
  'OM', 'PA', 'PE', 'PF', 'PG', 'PH', 'PK', 'PL', 'PM', 'PN', 'PR', 'PS', 'PT', 'PW', 'PY', 'QA', 'RE', 'RO', 'RS',
  'RU', 'RW', 'SA', 'SB', 'SC', 'SD', 'SE', 'SG', 'SH', 'SI', 'SJ', 'SK', 'SL', 'SM', 'SN', 'SO', 'SR', 'SS', 'ST',
  'SV', 'SX', 'SY', 'SZ', 'TC', 'TD', 'TF', 'TG', 'TH', 'TJ', 'TK', 'TL', 'TM', 'TN', 'TO', 'TR', 'TT', 'TV', 'TW',
  'TZ', 'UA', 'UG', 'UM', 'US', 'UY', 'UZ', 'VA', 'VC', 'VE', 'VG', 'VI', 'VN', 'VU', 'WF', 'WS', 'YE', 'YT', 'ZA',
  'ZM', 'ZW',
] // prettier-ignore

/** ISO 4217 currency codes the browser knows, or a short fallback list. */
export function currencyCodes(): string[] {
  try {
    return Intl.supportedValuesOf('currency')
  } catch {
    return ['CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'NOK', 'PLN', 'SEK', 'USD']
  }
}

/** A code's name in the given language, or the code itself when the browser has no name for it. */
export function displayName(code: string, type: 'region' | 'currency', language: string): string {
  try {
    return new Intl.DisplayNames([language], { type }).of(code) ?? code
  } catch {
    return code
  }
}

/** {@link missingInvoiceFields} for the form as typed, so its note updates while the details are filled in. */
export function missingInvoiceFieldsForDraft(draft: BillingDraft | null): MissingInvoiceField[] {
  if (!draft) return missingInvoiceFields(undefined, undefined)
  const { billing, person } = billingFromDraft(draft)
  return missingInvoiceFields(billing, person ?? undefined)
}
