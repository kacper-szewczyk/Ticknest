// Emulator test: deleting or disabling an account cuts off its MCP connections. Run with `npm run test:emulators` from
// the repository root; functions/.env.demo-ticknest turns the MCP server on.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { authorize, PROJECT_ID, refresh, rpcStatus, signUp, tool } from './mcpClient.mjs'

const app = initializeApp({ projectId: PROJECT_ID }, 'mcp-account-deletion-test')
const db = getFirestore(app)
const auth = getAuth(app)

let workspaceId

before(async () => {
  const workspace = db.collection('workspaces').doc()
  workspaceId = workspace.id
  const now = FieldValue.serverTimestamp()
  await workspace.set({ name: 'Acme', ownerUid: 'someone-else', weekStartsOn: 1, createdAt: now, updatedAt: now })
})

after(async () => {
  await deleteApp(app)
})

/** A new user who is a member of the workspace and has connected an AI app to it. */
async function connectedMember() {
  const user = await signUp()
  await db
    .collection('workspaces')
    .doc(workspaceId)
    .collection('members')
    .doc(user.uid)
    .set({
      uid: user.uid,
      email: `${user.uid}@example.test`,
      displayName: 'Dana',
      role: 'member',
      status: 'active',
      joinedAt: FieldValue.serverTimestamp(),
    })
  const { clientId, tokens } = await authorize(user)
  // Calling a tool opens the server's signed-in session for the user, so the test also covers a warm session.
  const { workspaces } = await tool(tokens.access_token, 'list_workspaces', {})
  assert.deepEqual(
    workspaces.map(({ id }) => id),
    [workspaceId],
  )
  return { user, clientId, tokens }
}

async function grantsOf(uid) {
  return (await db.collection('mcpGrants').where('uid', '==', uid).get()).size
}

test('deleting the account stops its tokens, removes its connections, and does not bring the account back', async () => {
  const { user, clientId, tokens } = await connectedMember()
  assert.equal(await grantsOf(user.uid), 1)

  await auth.deleteUser(user.uid)

  assert.equal(await rpcStatus(tokens.access_token, 'tools/call', { name: 'list_workspaces', arguments: {} }), 401)
  assert.equal((await refresh(clientId, tokens.refresh_token)).status, 400)
  // Signing in as a deleted uid with a custom token would create it again; the server must not get that far.
  await assert.rejects(auth.getUser(user.uid), { code: 'auth/user-not-found' })

  // The Auth trigger deletes the grants shortly after the account.
  for (let attempt = 0; attempt < 50 && (await grantsOf(user.uid)) > 0; attempt++) await delay(200)
  assert.equal(await grantsOf(user.uid), 0)
})

test('disabling the account stops its tokens until it is enabled again', async () => {
  const { user, clientId, tokens } = await connectedMember()

  await auth.updateUser(user.uid, { disabled: true })
  assert.equal(await rpcStatus(tokens.access_token, 'tools/call', { name: 'list_workspaces', arguments: {} }), 401)
  assert.equal((await refresh(clientId, tokens.refresh_token)).status, 400)
  assert.equal((await auth.getUser(user.uid)).disabled, true)
  // Disabling keeps the connection, so it works again once the account is enabled.
  assert.equal(await grantsOf(user.uid), 1)

  await auth.updateUser(user.uid, { disabled: false })
  const refreshed = await refresh(clientId, tokens.refresh_token)
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body))
  const { workspaces } = await tool(refreshed.body.access_token, 'list_workspaces', {})
  assert.equal(workspaces.length, 1)
})
