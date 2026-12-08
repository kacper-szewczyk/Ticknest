// A small client for the Fakturownia API (https://github.com/fakturownia/API). Only Cloud Functions call it, with the
// account's API token as a Bearer token, so the token never reaches a browser and CORS does not apply.

/** A connected account: the subdomain of `SUBDOMAIN.fakturownia.pl` and its API token. */
export type FakturowniaAccount = { subdomain: string; apiToken: string }

/**
 * What went wrong, mapped from the HTTP status. `messages` are Fakturownia's own validation messages. `noSeller` is a
 * validation error for an account without company details, which Fakturownia needs for the seller on every invoice.
 */
export type FakturowniaErrorKind =
  'unauthorized' | 'notFound' | 'validation' | 'noSeller' | 'unavailable' | 'unexpected'

export class FakturowniaError extends Error {
  constructor(
    readonly kind: FakturowniaErrorKind,
    readonly status: number,
    readonly messages: string[] = [],
  ) {
    super(`Fakturownia request failed (${kind}, HTTP ${status})`)
  }
}

const REQUEST_TIMEOUT_MS = 20_000

/**
 * The account's base URL. FAKTUROWNIA_URL_TEMPLATE replaces `{subdomain}` and is only meant for the emulator tests,
 * which point it at a local mock; the subdomain is validated by `normalizeSubdomain`, so it cannot change the host.
 */
export function fakturowniaBaseUrl(subdomain: string): string {
  const template = process.env.FAKTUROWNIA_URL_TEMPLATE || 'https://{subdomain}.fakturownia.pl'
  return template.replace('{subdomain}', subdomain)
}

/** Flattens a 422 body (`{"code": "error", "message": {"field": ["text"]}}`, or a plain string) into messages. */
export function validationMessages(body: unknown): string[] {
  if (!body || typeof body !== 'object') return []
  const message = (body as { message?: unknown }).message
  if (typeof message === 'string') return [message]
  if (!message || typeof message !== 'object') return []
  return Object.entries(message as Record<string, unknown>).flatMap(([field, value]) => {
    const texts = Array.isArray(value) ? value : [value]
    return texts.filter((text): text is string => typeof text === 'string').map((text) => `${field}: ${text}`)
  })
}

function errorKind(status: number): FakturowniaErrorKind {
  if (status === 401 || status === 403) return 'unauthorized'
  if (status === 404) return 'notFound'
  if (status === 422) return 'validation'
  if (status === 429 || status >= 500) return 'unavailable'
  return 'unexpected'
}

async function request(
  account: FakturowniaAccount,
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${fakturowniaBaseUrl(account.subdomain)}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${account.apiToken}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch {
    // An unknown subdomain fails DNS; a timeout or network error also lands here.
    throw new FakturowniaError('unavailable', 0)
  }
  const text = await response.text()
  let parsed: unknown = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {
    parsed = null
  }
  // Some endpoints answer 200 with `{"status": "error"}`; treat that as a validation error.
  const failedOk = parsed !== null && typeof parsed === 'object' && (parsed as { code?: unknown }).code === 'error'
  if (!response.ok || failedOk) {
    const kind = response.ok ? 'validation' : errorKind(response.status)
    const messages = validationMessages(parsed)
    const noSeller = kind === 'validation' && messages.some((message) => message.startsWith('seller_name:'))
    throw new FakturowniaError(noSeller ? 'noSeller' : kind, response.status, messages)
  }
  return parsed
}

/** Checks the subdomain and token with the cheapest authenticated call: one invoice from the list. */
export async function verifyAccount(account: FakturowniaAccount): Promise<void> {
  const result = await request(account, 'GET', '/invoices.json?page=1&per_page=1')
  if (!Array.isArray(result)) throw new FakturowniaError('unexpected', 200)
}

/** The fields Tickness keeps from an invoice. */
export type FakturowniaInvoice = {
  id: number
  number: string
  token: string | null
  govStatus: string | null
  govId: string | null
  /** The invoice's Fakturownia client and `buyer_*` fields, which a correction of it repeats. */
  clientId: number | null
  buyer: Record<string, string | boolean>
}

export function readInvoice(value: unknown): FakturowniaInvoice {
  if (!value || typeof value !== 'object') throw new FakturowniaError('unexpected', 200)
  const data = value as Record<string, unknown>
  if (typeof data.id !== 'number') throw new FakturowniaError('unexpected', 200)
  const text = (key: string) => (typeof data[key] === 'string' && data[key] ? (data[key] as string) : null)
  return {
    id: data.id,
    number: text('number') ?? String(data.id),
    token: text('token'),
    govStatus: text('gov_status'),
    govId: text('gov_id'),
    clientId: typeof data.client_id === 'number' ? data.client_id : null,
    buyer: Object.fromEntries(
      Object.entries(data).filter(
        (entry): entry is [string, string | boolean] =>
          entry[0].startsWith('buyer_') && (typeof entry[1] === 'string' || typeof entry[1] === 'boolean'),
      ),
    ),
  }
}

/** `POST /invoices.json`. `invoice` is the body's `invoice` object: kind, dates, buyer, currency and positions. */
export async function createInvoice(
  account: FakturowniaAccount,
  invoice: Record<string, unknown>,
): Promise<FakturowniaInvoice> {
  return readInvoice(await request(account, 'POST', '/invoices.json', { invoice }))
}

/** `GET /invoices/{id}.json`, for its number, KSeF status and buyer. */
export async function getInvoice(account: FakturowniaAccount, id: number): Promise<FakturowniaInvoice> {
  return readInvoice(await request(account, 'GET', `/invoices/${id}.json`))
}
