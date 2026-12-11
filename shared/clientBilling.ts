// Client billing details (the invoicing feature), shared by the web app and Cloud Functions. Pure: no Firebase, no
// i18n. See src/lib/clientBilling.ts for the form logic and docs/firestore-data-model.md for the storage.

export type BuyerType = 'company' | 'person'
export type TaxIdKind = 'nip' | 'euVat' | 'other' | 'none'

export const TAX_ID_KINDS: readonly TaxIdKind[] = ['nip', 'euVat', 'other', 'none']

/** The `billing` map of a company client. An empty `legalName` means the client's name. */
export type CompanyBilling = {
  buyerType: 'company'
  legalName: string
  taxIdKind: TaxIdKind
  taxId: string
  street: string
  postcode: string
  city: string
  country: string
  email: string
  currency: string
}

/** The `billing` map of a private-person client; the rest is in their {@link PersonBillingDetails}. */
export type PersonBilling = { buyerType: 'person'; country: string; currency: string }

export type ClientBilling = CompanyBilling | PersonBilling

/** `clientPersonBilling/{clientId}`, readable only by owners and managers. */
export type PersonBillingDetails = {
  firstName: string
  lastName: string
  street: string
  postcode: string
  city: string
  email: string
}

/** Data an automatic invoice needs, as translation keys under `clientBilling.missing`. */
export type MissingInvoiceField = 'billingDetails' | 'name' | 'taxId' | 'address' | 'country'

/**
 * What a client still lacks for an automatic invoice under the KSeF rules, which every connector checks at least: a
 * company needs a tax ID unless its kind is "none", and a person a first and last name. Both need a country and, in
 * practice, a full address. The legal name falls back to the client's name, so it is never missing.
 */
export function missingInvoiceFields(
  billing: ClientBilling | undefined,
  person: PersonBillingDetails | undefined,
): MissingInvoiceField[] {
  if (!billing) return ['billingDetails']
  const missing: MissingInvoiceField[] = []
  const blank = (value: string | undefined) => !value?.trim()
  if (billing.buyerType === 'company') {
    if (billing.taxIdKind !== 'none' && blank(billing.taxId)) missing.push('taxId')
  } else if (blank(person?.firstName) || blank(person?.lastName)) {
    missing.push('name')
  }
  const address = billing.buyerType === 'company' ? billing : person
  if (blank(address?.street) || blank(address?.postcode) || blank(address?.city)) missing.push('address')
  if (blank(billing.country)) missing.push('country')
  return missing
}

/** Reads a stored `billing` map, ignoring anything malformed rather than failing the whole catalog. */
export function readClientBilling(value: unknown): ClientBilling | undefined {
  if (!value || typeof value !== 'object') return undefined
  const data = value as Record<string, unknown>
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '')
  if (data.buyerType === 'person') return { buyerType: 'person', country: text('country'), currency: text('currency') }
  if (data.buyerType !== 'company') return undefined
  const taxIdKind = TAX_ID_KINDS.includes(data.taxIdKind as TaxIdKind) ? (data.taxIdKind as TaxIdKind) : 'other'
  return {
    buyerType: 'company',
    legalName: text('legalName'),
    taxIdKind,
    taxId: text('taxId'),
    street: text('street'),
    postcode: text('postcode'),
    city: text('city'),
    country: text('country'),
    email: text('email'),
    currency: text('currency'),
  }
}

export function readPersonBillingDetails(data: Record<string, unknown>): PersonBillingDetails {
  const text = (key: string) => (typeof data[key] === 'string' ? (data[key] as string) : '')
  return {
    firstName: text('firstName'),
    lastName: text('lastName'),
    street: text('street'),
    postcode: text('postcode'),
    city: text('city'),
    email: text('email'),
  }
}
