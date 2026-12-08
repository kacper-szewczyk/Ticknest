// A small client for the Fakturownia API (https://github.com/fakturownia/API). Only Cloud Functions call it, with the
// account's API token as a Bearer token, so the token never reaches a browser and CORS does not apply.

/** A connected account: the subdomain of `SUBDOMAIN.fakturownia.pl` and its API token. */
export type FakturowniaAccount = { subdomain: string; apiToken: string }

/** What went wrong, mapped from the HTTP status. `messages` are Fakturownia's own validation messages. */
export type FakturowniaErrorKind = 'unauthorized' | 'notFound' | 'validation' | 'unavailable' | 'unexpected'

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
  if (!response.ok) throw new FakturowniaError(errorKind(response.status), response.status, validationMessages(parsed))
  // Some endpoints answer 200 with `{"status": "error"}`; treat that as a validation error.
  if (parsed && typeof parsed === 'object' && (parsed as { code?: unknown }).code === 'error') {
    throw new FakturowniaError('validation', response.status, validationMessages(parsed))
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
  }
}

/** `POST /invoices.json`. `invoice` is the body's `invoice` object: kind, dates, buyer, currency and positions. */
export async function createInvoice(
  account: FakturowniaAccount,
  invoice: Record<string, unknown>,
): Promise<FakturowniaInvoice> {
  return readInvoice(await request(account, 'POST', '/invoices.json', { invoice }))
}

/** `GET /invoices/{id}.json`, for its number and KSeF status. */
export async function getInvoice(account: FakturowniaAccount, id: number): Promise<FakturowniaInvoice> {
  return readInvoice(await request(account, 'GET', `/invoices/${id}.json`))
}
