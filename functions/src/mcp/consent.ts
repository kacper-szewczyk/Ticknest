import { FieldValue, Timestamp, type DocumentData, type Firestore } from 'firebase-admin/firestore'
import { appError } from '../errors'
import { MCP_AUTH_CODES, MCP_AUTH_REQUESTS, MCP_GRANTS } from './collections'
import { AUTHORIZATION_CODE_TTL_MS, authorizationRedirect, hashSecret, newSecret } from './tokens'

/** What the consent page shows about a pending connection request. */
export type AuthorizationRequestSummary = { clientName: string; redirectHost: string }

/** A connected app, as listed in Settings. Times are epoch milliseconds. */
export type McpConnection = { id: string; clientName: string; createdAt: number | null; lastUsedAt: number | null }

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/
const GRANT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export function getRequestId(data: Record<string, unknown>): string {
  const requestId = data.requestId
  if (typeof requestId !== 'string' || !REQUEST_ID_PATTERN.test(requestId)) {
    throw appError('invalid-argument', 'invalidField', { field: 'requestId' })
  }
  return requestId
}

export function getGrantId(data: Record<string, unknown>): string {
  const grantId = data.connectionId
  if (typeof grantId !== 'string' || !GRANT_ID_PATTERN.test(grantId)) {
    throw appError('invalid-argument', 'invalidField', { field: 'connectionId' })
  }
  return grantId
}

function redirectHost(redirectUri: string): string {
  const url = new URL(redirectUri)
  return url.host || url.protocol.replace(/:$/, '')
}

function isLive(data: DocumentData | undefined): data is DocumentData {
  return data !== undefined && data.expiresAt instanceof Timestamp && data.expiresAt.toMillis() > Date.now()
}

export async function describeAuthorizationRequest(
  db: Firestore,
  requestId: string,
): Promise<AuthorizationRequestSummary> {
  const request = (await db.collection(MCP_AUTH_REQUESTS).doc(hashSecret(requestId)).get()).data()
  if (!isLive(request)) throw appError('not-found', 'connectionRequestExpired')
  return { clientName: request.clientName as string, redirectHost: redirectHost(request.redirectUri as string) }
}

/**
 * Approves a pending request for the signed-in user and returns where the browser goes next: the client's redirect
 * URI with a single-use code. The request is consumed, so it cannot be approved twice.
 */
export async function approveAuthorizationRequest(
  db: Firestore,
  uid: string,
  requestId: string,
): Promise<{ redirectUrl: string }> {
  const requestRef = db.collection(MCP_AUTH_REQUESTS).doc(hashSecret(requestId))
  const code = newSecret()
  const codeRef = db.collection(MCP_AUTH_CODES).doc(hashSecret(code))
  return db.runTransaction(async (transaction) => {
    const request = (await transaction.get(requestRef)).data()
    if (!isLive(request)) throw appError('not-found', 'connectionRequestExpired')
    transaction.delete(requestRef)
    transaction.create(codeRef, {
      uid,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeChallenge: request.codeChallenge,
      scopes: request.scopes,
      resource: request.resource,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + AUTHORIZATION_CODE_TTL_MS),
    })
    return {
      redirectUrl: authorizationRedirect(request.redirectUri as string, { code }, request.state as string | null),
    }
  })
}

/** Declines a pending request and returns the client's redirect URI with `access_denied`. */
export async function denyAuthorizationRequest(db: Firestore, requestId: string): Promise<{ redirectUrl: string }> {
  const requestRef = db.collection(MCP_AUTH_REQUESTS).doc(hashSecret(requestId))
  return db.runTransaction(async (transaction) => {
    const request = (await transaction.get(requestRef)).data()
    if (!isLive(request)) throw appError('not-found', 'connectionRequestExpired')
    transaction.delete(requestRef)
    return {
      redirectUrl: authorizationRedirect(
        request.redirectUri as string,
        { error: 'access_denied', errorDescription: 'The user declined the connection.' },
        request.state as string | null,
      ),
    }
  })
}

export async function listConnections(db: Firestore, uid: string): Promise<McpConnection[]> {
  const snapshot = await db.collection(MCP_GRANTS).where('uid', '==', uid).get()
  const now = Date.now()
  const millis = (value: unknown) => (value instanceof Timestamp ? value.toMillis() : null)
  return snapshot.docs
    .filter((grant) => (millis(grant.data().refreshExpiresAt) ?? 0) > now)
    .map((grant) => ({
      id: grant.id,
      clientName: grant.data().clientName as string,
      createdAt: millis(grant.data().createdAt),
      lastUsedAt: millis(grant.data().lastUsedAt),
    }))
    .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
}

/** Deletes one of the user's connections; its access and refresh tokens stop working at once. */
export async function revokeConnection(db: Firestore, uid: string, grantId: string): Promise<void> {
  const grantRef = db.collection(MCP_GRANTS).doc(grantId)
  await db.runTransaction(async (transaction) => {
    const grant = (await transaction.get(grantRef)).data()
    if (!grant || grant.uid !== uid) throw appError('not-found', 'connectedAppNotFound')
    transaction.delete(grantRef)
  })
}

/** Deletes every connection of a user, when their account is deleted; returns how many there were. */
export async function revokeAllConnections(db: Firestore, uid: string): Promise<number> {
  const snapshot = await db.collection(MCP_GRANTS).where('uid', '==', uid).get()
  const writer = db.bulkWriter()
  for (const grant of snapshot.docs) void writer.delete(grant.ref)
  await writer.close()
  return snapshot.size
}
