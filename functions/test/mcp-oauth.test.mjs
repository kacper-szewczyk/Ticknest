// Emulator test for the MCP server's OAuth flow and its first tool. Run with `npm run test:emulators` from the
// repository root; functions/.env.demo-ticknest turns the MCP server on for the emulators.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'

const PROJECT_ID = 'demo-ticknest'
const REGION = 'europe-west1'
const APP_URL = 'http://127.0.0.1:5173'
const REDIRECT_URI = 'http://127.0.0.1:33418/callback'

if (!process.env.FIREBASE_EMULATOR_HUB || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run this test through the Firebase emulators: npm run test:emulators')
}

const emulators = await (await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)).json()
const AUTH_URL = `http://${emulators.auth.host}:${emulators.auth.port}`
const FUNCTIONS_URL = `http://127.0.0.1:${emulators.functions.port}`
const MCP_URL = `${FUNCTIONS_URL}/${PROJECT_ID}/${REGION}/mcp`

const app = initializeApp({ projectId: PROJECT_ID }, 'mcp-oauth-test')
const db = getFirestore(app)

let owner
let outsider
let workspaceId
let otherWorkspaceId

async function signUp() {
  const response = await fetch(`${AUTH_URL}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `${randomUUID()}@example.test`, password: 'test-password', returnSecureToken: true }),
  })
  const body = await response.json()
  assert.equal(response.status, 200, JSON.stringify(body))
  return { uid: body.localId, idToken: body.idToken }
}

async function call(user, name, data) {
  const response = await fetch(`${FUNCTIONS_URL}/${PROJECT_ID}/${REGION}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.idToken}` },
    body: JSON.stringify({ data }),
  })
  const body = await response.json()
  return body.error ? { ok: false, status: body.error.status } : { ok: true, result: body.result }
}

async function createWorkspace(name, members) {
  const workspaceRef = db.collection('workspaces').doc()
  const now = FieldValue.serverTimestamp()
  await workspaceRef.set({ name, ownerUid: members[0].uid, weekStartsOn: 1, createdAt: now, updatedAt: now })
  for (const [index, member] of members.entries()) {
    await workspaceRef
      .collection('members')
      .doc(member.uid)
      .set({
        uid: member.uid,
        email: `${member.uid}@example.test`,
        displayName: `Person ${index}`,
        role: index === 0 ? 'owner' : 'member',
        status: 'active',
        joinedAt: now,
      })
  }
  return workspaceRef.id
}

async function registerClient(metadata = {}) {
  const response = await fetch(`${MCP_URL}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test agent',
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      ...metadata,
    }),
  })
  return { status: response.status, body: await response.json() }
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

/** Starts an authorization like an MCP client and returns the request ID the consent page receives. */
async function startAuthorization(clientId, challenge, state = 'client-state') {
  const url = new URL(`${MCP_URL}/authorize`)
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    resource: MCP_URL,
  }).toString()
  const response = await fetch(url, { redirect: 'manual' })
  assert.equal(response.status, 302)
  const location = new URL(response.headers.get('location'))
  assert.equal(location.origin, APP_URL)
  return location.searchParams.get('mcpAuthRequest')
}

async function token(params) {
  const response = await fetch(`${MCP_URL}/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  })
  return { status: response.status, body: await response.json() }
}

/** Runs the whole flow for `user` and returns the client and its tokens. */
async function connect(user) {
  const { body: client } = await registerClient()
  const { verifier, challenge } = pkce()
  const requestId = await startAuthorization(client.client_id, challenge)
  const approved = await call(user, 'approveMcpAuthorization', { requestId })
  assert.equal(approved.ok, true)
  const code = new URL(approved.result.redirectUrl).searchParams.get('code')
  const exchanged = await token({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    client_id: client.client_id,
    redirect_uri: REDIRECT_URI,
  })
  assert.equal(exchanged.status, 200, JSON.stringify(exchanged.body))
  return { client, tokens: exchanged.body }
}

async function mcp(accessToken, message) {
  const response = await fetch(MCP_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }),
  })
  const text = await response.text()
  return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null }
}

function listWorkspaces(accessToken) {
  return mcp(accessToken, { method: 'tools/call', params: { name: 'list_workspaces', arguments: {} } })
}

before(async () => {
  owner = await signUp()
  outsider = await signUp()
  workspaceId = await createWorkspace('Acme', [owner])
  otherWorkspaceId = await createWorkspace('Not mine', [outsider])
})

after(async () => {
  await deleteApp(app)
})

test('advertises OAuth metadata for an issuer with a path', async () => {
  const resource = await (await fetch(`${MCP_URL}/.well-known/oauth-protected-resource`)).json()
  assert.equal(resource.resource, MCP_URL)
  assert.deepEqual(resource.authorization_servers, [MCP_URL])
  for (const path of ['/.well-known/oauth-authorization-server', '/.well-known/openid-configuration']) {
    const metadata = await (await fetch(`${MCP_URL}${path}`)).json()
    assert.equal(metadata.issuer, MCP_URL)
    assert.equal(metadata.token_endpoint, `${MCP_URL}/token`)
    assert.deepEqual(metadata.code_challenge_methods_supported, ['S256'])
  }
})

test('asks for a token, pointing at the protected resource metadata', async () => {
  const response = await mcp(null, { method: 'tools/list' })
  assert.equal(response.status, 401)
  assert.match(
    response.headers.get('www-authenticate'),
    /resource_metadata="[^"]+\/mcp\/\.well-known\/oauth-protected-resource"/,
  )
})

test('refuses redirect URIs a browser would run as code', async () => {
  for (const uri of ['javascript:alert(1)', 'data:text/html,hi', 'http://attacker.example/callback']) {
    const { status } = await registerClient({ redirect_uris: [uri] })
    assert.equal(status, 400, uri)
  }
})

test('connects, lists only the user’s workspaces, and refreshes', async () => {
  const { client, tokens } = await connect(owner)
  assert.equal(tokens.token_type, 'bearer')

  const initialized = await mcp(tokens.access_token, {
    method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
  })
  assert.equal(initialized.status, 200, JSON.stringify(initialized.body))
  assert.equal(initialized.body.result.serverInfo.name, 'tickness')

  const listed = await listWorkspaces(tokens.access_token)
  assert.equal(listed.status, 200, JSON.stringify(listed.body))
  const { workspaces } = listed.body.result.structuredContent
  assert.deepEqual(
    workspaces.map(({ id, name, role }) => ({ id, name, role })),
    [{ id: workspaceId, name: 'Acme', role: 'owner' }],
  )
  assert.ok(!workspaces.some(({ id }) => id === otherWorkspaceId))

  const refreshed = await token({
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
    client_id: client.client_id,
  })
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body))
  // Refresh rotates both tokens: the old ones stop working.
  assert.equal((await listWorkspaces(tokens.access_token)).status, 401)
  const reused = await token({
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
    client_id: client.client_id,
  })
  assert.equal(reused.status, 400)
  assert.equal((await listWorkspaces(refreshed.body.access_token)).status, 200)
})

test('a code works once, only with the right PKCE verifier', async () => {
  const { body: client } = await registerClient()
  const { verifier, challenge } = pkce()
  const requestId = await startAuthorization(client.client_id, challenge, 'abc')

  const summary = await call(owner, 'getMcpAuthorizationRequest', { requestId })
  assert.deepEqual(summary.result, { clientName: 'Test agent', redirectHost: '127.0.0.1:33418' })

  const approved = await call(owner, 'approveMcpAuthorization', { requestId })
  const redirect = new URL(approved.result.redirectUrl)
  assert.equal(`${redirect.origin}${redirect.pathname}`, REDIRECT_URI)
  assert.equal(redirect.searchParams.get('state'), 'abc')
  assert.equal((await call(owner, 'approveMcpAuthorization', { requestId })).status, 'NOT_FOUND')

  const code = redirect.searchParams.get('code')
  const base = { grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: REDIRECT_URI }
  assert.equal((await token({ ...base, code_verifier: pkce().verifier })).status, 400)
  assert.equal((await token({ ...base, code_verifier: verifier })).status, 200)
  assert.equal((await token({ ...base, code_verifier: verifier })).status, 400)
})

test('declining sends the client access_denied', async () => {
  const { body: client } = await registerClient()
  const requestId = await startAuthorization(client.client_id, pkce().challenge, 'xyz')
  const denied = await call(owner, 'denyMcpAuthorization', { requestId })
  const redirect = new URL(denied.result.redirectUrl)
  assert.equal(redirect.searchParams.get('error'), 'access_denied')
  assert.equal(redirect.searchParams.get('state'), 'xyz')
  assert.equal(redirect.searchParams.has('code'), false)
})

test('the consent callables need a signed-in user', async () => {
  const response = await fetch(`${FUNCTIONS_URL}/${PROJECT_ID}/${REGION}/approveMcpAuthorization`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data: { requestId: randomBytes(32).toString('base64url') } }),
  })
  assert.equal((await response.json()).error.status, 'UNAUTHENTICATED')
})

test('Settings lists connections, and revoking one cuts it off at once', async () => {
  const { tokens } = await connect(owner)
  const listed = await call(owner, 'listMcpConnections', {})
  const connectionId = tokens.access_token.split('.')[0]
  const connection = listed.result.connections.find(({ id }) => id === connectionId)
  assert.equal(connection.clientName, 'Test agent')
  assert.equal(typeof connection.lastUsedAt, 'number')

  assert.equal((await call(outsider, 'revokeMcpConnection', { connectionId })).status, 'NOT_FOUND')
  assert.equal((await listWorkspaces(tokens.access_token)).status, 200)

  assert.equal((await call(owner, 'revokeMcpConnection', { connectionId })).ok, true)
  assert.equal((await listWorkspaces(tokens.access_token)).status, 401)
  const remaining = await call(owner, 'listMcpConnections', {})
  assert.ok(!remaining.result.connections.some(({ id }) => id === connectionId))
})

test('the client can revoke its own token', async () => {
  const { client, tokens } = await connect(owner)
  const response = await fetch(`${MCP_URL}/revoke`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: tokens.refresh_token, client_id: client.client_id }).toString(),
  })
  assert.equal(response.status, 200)
  assert.equal((await listWorkspaces(tokens.access_token)).status, 401)
})

test('a removed member no longer sees the workspace', async () => {
  const member = await signUp()
  const sharedId = await createWorkspace('Shared', [outsider, member])
  const { tokens } = await connect(member)
  let listed = await listWorkspaces(tokens.access_token)
  assert.deepEqual(
    listed.body.result.structuredContent.workspaces.map(({ id }) => id),
    [sharedId],
  )
  await db.collection('workspaces').doc(sharedId).collection('members').doc(member.uid).update({ status: 'removed' })
  listed = await listWorkspaces(tokens.access_token)
  assert.deepEqual(listed.body.result.structuredContent.workspaces, [])
})
