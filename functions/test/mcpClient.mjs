// An MCP client for the emulator tests: signs people up, runs the OAuth flow and calls tools.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

export const PROJECT_ID = 'demo-ticknest'
const REGION = 'europe-west1'
const REDIRECT_URI = 'http://127.0.0.1:33418/callback'

if (!process.env.FIREBASE_EMULATOR_HUB || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run this test through the Firebase emulators: npm run test:emulators')
}

const emulators = await (await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)).json()
const AUTH_URL = `http://${emulators.auth.host}:${emulators.auth.port}`
const FUNCTIONS_URL = `http://127.0.0.1:${emulators.functions.port}`
const MCP_URL = `${FUNCTIONS_URL}/${PROJECT_ID}/${REGION}/mcp`

export async function signUp() {
  const response = await fetch(`${AUTH_URL}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${randomUUID()}@example.test`, password: 'test-password', returnSecureToken: true }),
  })
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return { uid: body.localId, idToken: body.idToken }
}

export async function callable(user, name, data) {
  const response = await fetch(`${FUNCTIONS_URL}/${PROJECT_ID}/${REGION}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.idToken}` },
    body: JSON.stringify({ data }),
  })
  const body = await response.json()
  assert.equal(body.error, undefined, JSON.stringify(body.error))
  return body.result
}

/** Registers a client and runs the OAuth flow for `user`, returning an access token. */
export async function connect(user) {
  return (await authorize(user)).tokens.access_token
}

/** Registers a client and runs the OAuth flow for `user`, returning the client ID and the token response. */
export async function authorize(user) {
  const registered = await fetch(`${MCP_URL}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Tools test',
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    }),
  })
  const client = await registered.json()
  const verifier = randomBytes(32).toString('base64url')
  const authorize = new URL(`${MCP_URL}/authorize`)
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: client.client_id,
    redirect_uri: REDIRECT_URI,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    state: 'state',
    resource: MCP_URL,
  }).toString()
  const redirect = await fetch(authorize, { redirect: 'manual' })
  const requestId = new URL(redirect.headers.get('location')).searchParams.get('mcpAuthRequest')
  const { redirectUrl } = await callable(user, 'approveMcpAuthorization', { requestId })
  const response = await fetch(`${MCP_URL}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: new URL(redirectUrl).searchParams.get('code'),
      code_verifier: verifier,
      client_id: client.client_id,
      redirect_uri: REDIRECT_URI,
    }).toString(),
  })
  const tokens = await response.json()
  assert.equal(response.status, 200, JSON.stringify(tokens))
  return { clientId: client.client_id, tokens }
}

/** Exchanges a refresh token, returning the HTTP status and the response body. */
export async function refresh(clientId, refreshToken) {
  const response = await fetch(`${MCP_URL}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: clientId,
    }).toString(),
  })
  return { status: response.status, body: await response.json() }
}

/** Sends one JSON-RPC message without asserting the result, returning the HTTP status. */
export async function rpcStatus(accessToken, method, params) {
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  await response.body?.cancel()
  return response.status
}

export async function rpc(accessToken, method, params) {
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  assert.equal(response.status, 200)
  return (await response.json()).result
}

/** Calls a tool and returns its structured result, or `{ error }` with the text of an error result. */
export async function tool(accessToken, name, args) {
  const result = await rpc(accessToken, 'tools/call', { name, arguments: args })
  return result.isError ? { error: result.content[0].text } : result.structuredContent
}
