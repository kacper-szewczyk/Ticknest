import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** How long an access token is valid. Clients refresh it with the refresh token. */
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60
/** A connection that is not refreshed for this long expires; the user connects again. Each refresh extends it. */
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** How long the user has to approve a connection on the consent page. */
export const AUTHORIZATION_REQUEST_TTL_MS = 10 * 60 * 1000
/** How long a client has to exchange an authorization code. */
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000
/** `lastUsedAt` is updated at most this often, so a busy connection does not write on every call. */
export const LAST_USED_WRITE_INTERVAL_MS = 60 * 60 * 1000

const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

/** A random, URL-safe secret with 256 bits of entropy. */
export function newSecret(): string {
  return randomBytes(32).toString('base64url')
}

/** Tokens and codes are stored only as SHA-256 hashes, so a leaked database copy cannot be replayed. */
export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

/** Access and refresh tokens name their connection (grant) so it can be looked up by ID: `<grantId>.<secret>`. */
export function composeToken(grantId: string, secret: string): string {
  return `${grantId}.${secret}`
}

export function parseToken(token: string): { grantId: string; secret: string } | null {
  const separator = token.indexOf('.')
  if (separator < 0) return null
  const grantId = token.slice(0, separator)
  const secret = token.slice(separator + 1)
  if (!ID_PATTERN.test(grantId) || !SECRET_PATTERN.test(secret)) return null
  return { grantId, secret }
}

/** Compares a presented secret with a stored hash in constant time. */
export function secretMatches(secret: string, expectedHash: unknown): boolean {
  if (typeof expectedHash !== 'string' || !/^[0-9a-f]{64}$/.test(expectedHash)) return false
  return timingSafeEqual(Buffer.from(hashSecret(secret), 'hex'), Buffer.from(expectedHash, 'hex'))
}

// Browsers run these schemes as code or local content instead of navigating, so they can never be a redirect target.
const BLOCKED_REDIRECT_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
  'blob:',
  'about:',
  'filesystem:',
])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Whether a client may register this redirect URI: HTTPS, HTTP on a loopback address (native apps, RFC 8252), or a
 * private-use scheme such as `cursor://`. The consent page navigates to it, so script and local schemes are refused.
 */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.hash) return false
  if (url.protocol === 'https:') return url.hostname.length > 0
  if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname)
  if (BLOCKED_REDIRECT_SCHEMES.has(url.protocol)) return false
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol)
}

/** The authorization response: the client's redirect URI with either a code or an error, and the client's state. */
export function authorizationRedirect(
  redirectUri: string,
  result: { code: string } | { error: string; errorDescription?: string },
  state: string | null,
): string {
  const url = new URL(redirectUri)
  if ('code' in result) {
    url.searchParams.set('code', result.code)
  } else {
    url.searchParams.set('error', result.error)
    if (result.errorDescription) url.searchParams.set('error_description', result.errorDescription)
  }
  if (state !== null) url.searchParams.set('state', state)
  return url.toString()
}
