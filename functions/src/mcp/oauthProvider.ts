import { randomUUID } from 'node:crypto'
import type { Response } from 'express'
import { getAuth, type Auth } from 'firebase-admin/auth'
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore'
import type { OAuthRegisteredClientsStore } from '@modelcontextprotocol/sdk/server/auth/clients.js'
import {
  InvalidClientMetadataError,
  InvalidGrantError,
  InvalidTokenError,
} from '@modelcontextprotocol/sdk/server/auth/errors.js'
import type { AuthorizationParams, OAuthServerProvider } from '@modelcontextprotocol/sdk/server/auth/provider.js'
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js'
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js'
import {
  ACCESS_TOKEN_TTL_SECONDS,
  AUTHORIZATION_REQUEST_TTL_MS,
  LAST_USED_WRITE_INTERVAL_MS,
  REFRESH_TOKEN_TTL_MS,
  authorizationRedirect,
  composeToken,
  hashSecret,
  isAllowedRedirectUri,
  newSecret,
  parseToken,
  secretMatches,
} from './tokens'
import { CONSENT_PARAM, MCP_AUTH_CODES, MCP_AUTH_REQUESTS, MCP_CLIENTS, MCP_GRANTS } from './collections'

const MAX_REDIRECT_URIS = 10
const MAX_CLIENT_NAME_LENGTH = 100

/** Who a connection acts as, attached to every MCP request. */
export type McpAuthExtra = { uid: string; grantId: string }

type GrantDocument = {
  uid: string
  clientId: string
  clientName: string
  scopes: string[]
  resource: string | null
  accessTokenHash: string
  accessExpiresAt: Timestamp
  refreshTokenHash: string
  refreshExpiresAt: Timestamp
  createdAt: Timestamp | FieldValue
  lastUsedAt: Timestamp | FieldValue
}

/** The name shown on the consent page and in Settings: the client's own name, or its redirect host. */
export function clientDisplayName(client: Pick<OAuthClientInformationFull, 'client_name' | 'redirect_uris'>): string {
  const name = client.client_name?.trim()
  if (name) return name.slice(0, MAX_CLIENT_NAME_LENGTH)
  const [redirectUri] = client.redirect_uris
  try {
    return new URL(redirectUri).host || new URL(redirectUri).protocol.replace(/:$/, '')
  } catch {
    return 'MCP client'
  }
}

/**
 * Whether the person a grant acts as can still sign in. A deleted account must not come back through the grant: signing
 * in with a custom token for a deleted uid creates that Auth user again, so the MCP server checks before acting as it.
 */
async function isActiveUser(auth: Auth, uid: string): Promise<boolean> {
  try {
    return !(await auth.getUser(uid)).disabled
  } catch (error) {
    if ((error as { code?: string }).code === 'auth/user-not-found') return false
    throw error
  }
}

/** Resource indicators (RFC 8707) match when they are the same URL, ignoring a fragment and one trailing slash. */
function sameResource(a: URL | string, b: URL): boolean {
  const normalize = (value: string) => value.replace(/#.*$/, '').replace(/\/$/, '')
  return normalize(typeof a === 'string' ? a : a.href) === normalize(b.href)
}

function isExpired(value: unknown, now = Date.now()): boolean {
  return !(value instanceof Timestamp) || value.toMillis() <= now
}

/** Firestore rejects `undefined`, and the registered metadata is plain JSON, so it is stored without them. */
function withoutUndefined<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

/**
 * The OAuth 2.1 authorization server behind the MCP endpoint, storing clients, pending requests, codes and connections
 * in Firestore. Users sign in and approve on the Tickness web app (see `consent.ts`); tokens are opaque and stored
 * hashed, so deleting a connection revokes it at once. Every use also checks that the user's account still exists and
 * is not disabled.
 */
export class FirestoreOAuthProvider implements OAuthServerProvider {
  readonly clientsStore: OAuthRegisteredClientsStore

  constructor(
    private readonly db: Firestore,
    /** The MCP server URL: OAuth issuer and resource identifier. */
    private readonly baseUrl: URL,
    /** The Tickness web app, which hosts the consent page. */
    private readonly appUrl: string,
    private readonly auth: Auth = getAuth(),
  ) {
    this.clientsStore = {
      getClient: async (clientId) => {
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(clientId)) return undefined
        const snapshot = await db.collection(MCP_CLIENTS).doc(clientId).get()
        if (!snapshot.exists) return undefined
        const { createdAt: _createdAt, ...client } = snapshot.data() as OAuthClientInformationFull & {
          createdAt?: unknown
        }
        return client
      },
      registerClient: async (client) => {
        const redirectUris = client.redirect_uris
        if (redirectUris.length === 0 || redirectUris.length > MAX_REDIRECT_URIS) {
          throw new InvalidClientMetadataError(`Register between 1 and ${MAX_REDIRECT_URIS} redirect URIs.`)
        }
        const blocked = redirectUris.find((uri) => !isAllowedRedirectUri(uri))
        if (blocked) {
          throw new InvalidClientMetadataError(
            'Redirect URIs must use HTTPS, HTTP on a loopback address, or a private-use scheme.',
          )
        }
        // The SDK's registration handler always sets client_id; it is typed as optional on this method only.
        const registered = client as OAuthClientInformationFull
        const clientId = registered.client_id ?? randomUUID()
        const stored = withoutUndefined({
          ...registered,
          client_id: clientId,
          client_name: registered.client_name?.slice(0, MAX_CLIENT_NAME_LENGTH),
        })
        await db
          .collection(MCP_CLIENTS)
          .doc(clientId)
          .set({ ...stored, createdAt: FieldValue.serverTimestamp() })
        return stored
      },
    }
  }

  async authorize(client: OAuthClientInformationFull, params: AuthorizationParams, res: Response): Promise<void> {
    if (params.resource && !sameResource(params.resource, this.baseUrl)) {
      res.redirect(
        302,
        authorizationRedirect(
          params.redirectUri,
          { error: 'invalid_target', errorDescription: 'This server only issues tokens for itself.' },
          params.state ?? null,
        ),
      )
      return
    }
    const requestId = newSecret()
    await this.db
      .collection(MCP_AUTH_REQUESTS)
      .doc(hashSecret(requestId))
      .set({
        clientId: client.client_id,
        clientName: clientDisplayName(client),
        redirectUri: params.redirectUri,
        codeChallenge: params.codeChallenge,
        state: params.state ?? null,
        scopes: params.scopes ?? [],
        resource: params.resource?.href ?? null,
        createdAt: FieldValue.serverTimestamp(),
        expiresAt: Timestamp.fromMillis(Date.now() + AUTHORIZATION_REQUEST_TTL_MS),
      })
    const consentUrl = new URL('/', this.appUrl)
    consentUrl.searchParams.set(CONSENT_PARAM, requestId)
    res.redirect(302, consentUrl.toString())
  }

  async challengeForAuthorizationCode(client: OAuthClientInformationFull, authorizationCode: string): Promise<string> {
    const snapshot = await this.db.collection(MCP_AUTH_CODES).doc(hashSecret(authorizationCode)).get()
    const code = snapshot.data()
    if (!code || code.clientId !== client.client_id || isExpired(code.expiresAt)) {
      throw new InvalidGrantError('The authorization code is invalid or has expired.')
    }
    return code.codeChallenge as string
  }

  async exchangeAuthorizationCode(
    client: OAuthClientInformationFull,
    authorizationCode: string,
    _codeVerifier?: string,
    redirectUri?: string,
    resource?: URL,
  ): Promise<OAuthTokens> {
    const codeRef = this.db.collection(MCP_AUTH_CODES).doc(hashSecret(authorizationCode))
    const grantRef = this.db.collection(MCP_GRANTS).doc()
    return this.db.runTransaction(async (transaction) => {
      const code = (await transaction.get(codeRef)).data()
      // A code is single-use: it is deleted here, so a replay finds nothing.
      if (!code || code.clientId !== client.client_id || isExpired(code.expiresAt)) {
        throw new InvalidGrantError('The authorization code is invalid or has expired.')
      }
      if (redirectUri !== undefined && redirectUri !== code.redirectUri) {
        throw new InvalidGrantError('The redirect URI does not match the authorization request.')
      }
      if (resource && code.resource && !sameResource(resource, new URL(code.resource as string))) {
        throw new InvalidGrantError('The resource does not match the authorization request.')
      }
      transaction.delete(codeRef)
      if (!(await isActiveUser(this.auth, code.uid as string))) {
        throw new InvalidGrantError('The authorization code is invalid or has expired.')
      }
      const { tokens, hashes } = this.issueTokens(grantRef.id, code.scopes as string[])
      const grant: GrantDocument = {
        uid: code.uid as string,
        clientId: client.client_id,
        clientName: clientDisplayName(client),
        scopes: code.scopes as string[],
        resource: (code.resource as string | null) ?? null,
        ...hashes,
        createdAt: FieldValue.serverTimestamp(),
        lastUsedAt: FieldValue.serverTimestamp(),
      }
      transaction.create(grantRef, grant)
      return tokens
    })
  }

  async exchangeRefreshToken(client: OAuthClientInformationFull, refreshToken: string): Promise<OAuthTokens> {
    const parsed = parseToken(refreshToken)
    if (!parsed) throw new InvalidGrantError('The refresh token is invalid or has expired.')
    const grantRef = this.db.collection(MCP_GRANTS).doc(parsed.grantId)
    return this.db.runTransaction(async (transaction) => {
      const grant = (await transaction.get(grantRef)).data() as GrantDocument | undefined
      if (
        !grant ||
        grant.clientId !== client.client_id ||
        !secretMatches(parsed.secret, grant.refreshTokenHash) ||
        isExpired(grant.refreshExpiresAt)
      ) {
        throw new InvalidGrantError('The refresh token is invalid or has expired.')
      }
      if (!(await isActiveUser(this.auth, grant.uid))) {
        throw new InvalidGrantError('The refresh token is invalid or has expired.')
      }
      // Refresh tokens rotate: the old one stops working once the new pair is issued.
      const { tokens, hashes } = this.issueTokens(grantRef.id, grant.scopes)
      transaction.update(grantRef, { ...hashes, lastUsedAt: FieldValue.serverTimestamp() })
      return tokens
    })
  }

  async verifyAccessToken(token: string): Promise<AuthInfo> {
    const parsed = parseToken(token)
    if (!parsed) throw new InvalidTokenError('The access token is invalid or has expired.')
    const grantRef = this.db.collection(MCP_GRANTS).doc(parsed.grantId)
    const grant = (await grantRef.get()).data() as GrantDocument | undefined
    if (!grant || !secretMatches(parsed.secret, grant.accessTokenHash) || isExpired(grant.accessExpiresAt)) {
      throw new InvalidTokenError('The access token is invalid or has expired.')
    }
    // Checked on every request, so deleting or disabling the account cuts the connection off at once.
    if (!(await isActiveUser(this.auth, grant.uid))) {
      throw new InvalidTokenError('The access token is invalid or has expired.')
    }
    const lastUsedAt = grant.lastUsedAt instanceof Timestamp ? grant.lastUsedAt.toMillis() : 0
    if (Date.now() - lastUsedAt > LAST_USED_WRITE_INTERVAL_MS) {
      await grantRef.update({ lastUsedAt: FieldValue.serverTimestamp() })
    }
    const extra: McpAuthExtra = { uid: grant.uid, grantId: grantRef.id }
    return {
      token,
      clientId: grant.clientId,
      scopes: grant.scopes,
      expiresAt: Math.floor(grant.accessExpiresAt.toMillis() / 1000),
      resource: new URL(grant.resource ?? this.baseUrl.href),
      extra,
    }
  }

  async revokeToken(client: OAuthClientInformationFull, request: OAuthTokenRevocationRequest): Promise<void> {
    const parsed = parseToken(request.token)
    if (!parsed) return
    const grantRef = this.db.collection(MCP_GRANTS).doc(parsed.grantId)
    const grant = (await grantRef.get()).data() as GrantDocument | undefined
    if (!grant || grant.clientId !== client.client_id) return
    if (secretMatches(parsed.secret, grant.accessTokenHash) || secretMatches(parsed.secret, grant.refreshTokenHash)) {
      await grantRef.delete()
    }
  }

  private issueTokens(grantId: string, scopes: string[]) {
    const accessSecret = newSecret()
    const refreshSecret = newSecret()
    const now = Date.now()
    const tokens: OAuthTokens = {
      access_token: composeToken(grantId, accessSecret),
      token_type: 'bearer',
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      refresh_token: composeToken(grantId, refreshSecret),
      ...(scopes.length > 0 ? { scope: scopes.join(' ') } : {}),
    }
    const hashes = {
      accessTokenHash: hashSecret(accessSecret),
      accessExpiresAt: Timestamp.fromMillis(now + ACCESS_TOKEN_TTL_SECONDS * 1000),
      refreshTokenHash: hashSecret(refreshSecret),
      refreshExpiresAt: Timestamp.fromMillis(now + REFRESH_TOKEN_TTL_MS),
    }
    return { tokens, hashes }
  }
}
