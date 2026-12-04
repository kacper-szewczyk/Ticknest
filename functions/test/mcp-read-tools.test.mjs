// Emulator test for the MCP read tools: catalog, members, time entries and hour totals, for each role. Run with
// `npm run test:emulators` from the repository root; functions/.env.demo-ticknest turns the MCP server on.
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'

const PROJECT_ID = 'demo-ticknest'
const REGION = 'europe-west1'
const REDIRECT_URI = 'http://127.0.0.1:33418/callback'

if (!process.env.FIREBASE_EMULATOR_HUB || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run this test through the Firebase emulators: npm run test:emulators')
}

const emulators = await (await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)).json()
const AUTH_URL = `http://${emulators.auth.host}:${emulators.auth.port}`
const FUNCTIONS_URL = `http://127.0.0.1:${emulators.functions.port}`
const MCP_URL = `${FUNCTIONS_URL}/${PROJECT_ID}/${REGION}/mcp`

const app = initializeApp({ projectId: PROJECT_ID }, 'mcp-read-tools-test')
const db = getFirestore(app)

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

async function callable(user, name, data) {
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
async function connect(user) {
  const registered = await fetch(`${MCP_URL}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Read tools test',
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
  return tokens.access_token
}

async function rpc(accessToken, method, params) {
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
async function tool(accessToken, name, args) {
  const result = await rpc(accessToken, 'tools/call', { name, arguments: args })
  return result.isError ? { error: result.content[0].text } : result.structuredContent
}

let owner
let member
let outsider
let ownerToken
let memberToken
let workspaceId
let otherWorkspaceId

const at = (iso) => Timestamp.fromDate(new Date(iso))

async function seed() {
  const now = FieldValue.serverTimestamp()
  const workspace = db.collection('workspaces').doc()
  workspaceId = workspace.id
  await workspace.set({ name: 'Acme', ownerUid: owner.uid, weekStartsOn: 1, createdAt: now, updatedAt: now })
  const people = [
    [owner, 'owner', 'Olga', 'Europe/Warsaw'],
    [member, 'member', 'Mark', 'Europe/Warsaw'],
  ]
  for (const [person, role, displayName, timezone] of people) {
    await workspace
      .collection('members')
      .doc(person.uid)
      .set({
        uid: person.uid,
        email: `${displayName.toLowerCase()}@example.test`,
        displayName,
        role,
        status: 'active',
        timezone,
        joinedAt: now,
      })
  }
  const add = (group, id, data) =>
    workspace
      .collection(group)
      .doc(id)
      .set({ ...data, createdAt: now, updatedAt: now })
  await add('clients', 'maple', { name: 'Maple', archived: false })
  await add('clients', 'old', { name: 'Old Client', archived: true })
  await add('projects', 'portal', {
    name: 'Portal',
    clientId: 'maple',
    description: '',
    color: '#000000',
    estimateMinutes: null,
    archived: false,
  })
  await add('tasks', 'design', {
    name: 'Design',
    projectId: 'portal',
    estimateMinutes: 600,
    billable: true,
    archived: false,
  })

  const entry = (userId, start, minutes, extra = {}) => ({
    userId,
    description: 'Work',
    clientName: null,
    projectName: null,
    taskName: null,
    clientId: null,
    projectId: null,
    taskId: null,
    billable: false,
    startAt: at(start),
    endAt: start ? Timestamp.fromMillis(Date.parse(start) + minutes * 60_000) : null,
    ...extra,
  })
  const portal = { clientId: 'maple', clientName: 'Maple', projectId: 'portal', projectName: 'Portal' }
  const entries = {
    // 23:30 UTC on Sunday 1 November is Monday 2 November in Warsaw.
    o1: entry(owner.uid, '2026-11-01T23:30:00Z', 60, { ...portal, billable: true }),
    o2: entry(owner.uid, '2026-11-04T09:00:00Z', 120, {
      ...portal,
      taskId: 'design',
      taskName: 'Design',
      billable: true,
    }),
    o3: entry(owner.uid, '2026-11-05T09:00:00Z', 30),
    m1: entry(member.uid, '2026-11-03T08:00:00Z', 90, portal),
    m2: entry(member.uid, '2026-11-06T08:00:00Z', 45),
    // Outside the range.
    m3: entry(member.uid, '2026-12-01T08:00:00Z', 45),
  }
  for (const [id, data] of Object.entries(entries)) {
    await workspace
      .collection('timeEntries')
      .doc(id)
      .set({ ...data, createdAt: now, updatedAt: now })
  }
  // A running timer is not a completed entry.
  await workspace
    .collection('timeEntries')
    .doc('running')
    .set({ ...entry(member.uid, '2026-11-06T10:00:00Z', 0), endAt: null, createdAt: now, updatedAt: now })

  const other = db.collection('workspaces').doc()
  otherWorkspaceId = other.id
  await other.set({ name: 'Not mine', ownerUid: outsider.uid, weekStartsOn: 1, createdAt: now, updatedAt: now })
  await other.collection('members').doc(outsider.uid).set({
    uid: outsider.uid,
    email: 'out@example.test',
    displayName: 'Out',
    role: 'owner',
    status: 'active',
    joinedAt: now,
  })
}

const NOVEMBER = { startDate: '2026-11-01', endDate: '2026-11-30' }

before(async () => {
  owner = await signUp()
  member = await signUp()
  outsider = await signUp()
  await seed()
  ownerToken = await connect(owner)
  memberToken = await connect(member)
})

after(async () => {
  await deleteApp(app)
})

test('lists the read tools', async () => {
  const { tools } = await rpc(ownerToken, 'tools/list', {})
  const names = tools.map((item) => item.name)
  for (const name of ['list_workspaces', 'list_members', 'list_catalog', 'list_time_entries', 'summarize_time']) {
    assert.ok(names.includes(name), `${name} is listed`)
  }
  for (const item of tools) assert.equal(item.annotations?.readOnlyHint, true, `${item.name} is read-only`)
})

test('lists the catalog, with archived items only on request', async () => {
  const catalog = await tool(memberToken, 'list_catalog', { workspaceId })
  assert.deepEqual(
    catalog.clients.map((client) => client.name),
    ['Maple'],
  )
  assert.equal(catalog.projects[0].clientName, 'Maple')
  assert.deepEqual(
    catalog.tasks.map((task) => [task.name, task.projectName, task.billable]),
    [['Design', 'Portal', true]],
  )
  const all = await tool(memberToken, 'list_catalog', { workspaceId, includeArchived: true })
  assert.deepEqual(
    all.clients.map((client) => client.name),
    ['Maple', 'Old Client'],
  )
})

test('lists members with their roles', async () => {
  const { members } = await tool(memberToken, 'list_members', { workspaceId })
  assert.deepEqual(
    members.map((person) => [person.displayName, person.role, person.active]),
    [
      ['Mark', 'member', true],
      ['Olga', 'owner', true],
    ],
  )
})

test('refuses a workspace the user is not in', async () => {
  for (const name of ['list_catalog', 'list_members', 'list_time_entries', 'summarize_time']) {
    const result = await tool(ownerToken, name, { workspaceId: otherWorkspaceId, ...NOVEMBER })
    assert.match(result.error, /not a member/, name)
  }
})

test('a member lists only their own entries', async () => {
  const result = await tool(memberToken, 'list_time_entries', { workspaceId, ...NOVEMBER })
  assert.deepEqual(
    result.entries.map((item) => item.id),
    ['m2', 'm1'],
  )
  assert.equal(result.timeZone, 'Europe/Warsaw')
  assert.equal(result.nextCursor, null)
  assert.deepEqual(
    { ...result.entries[1], startAt: undefined, endAt: undefined },
    {
      id: 'm1',
      date: '2026-11-03',
      userId: member.uid,
      userName: 'Mark',
      description: 'Work',
      clientId: 'maple',
      clientName: 'Maple',
      projectId: 'portal',
      projectName: 'Portal',
      taskId: null,
      taskName: null,
      billable: false,
      start: '2026-11-03 09:00',
      end: '2026-11-03 10:30',
      startAt: undefined,
      endAt: undefined,
      durationSeconds: 5400,
      hours: 1.5,
    },
  )

  const someoneElse = await tool(memberToken, 'list_time_entries', { workspaceId, ...NOVEMBER, userId: owner.uid })
  assert.match(someoneElse.error, /only see their own time/)
  const totals = await tool(memberToken, 'summarize_time', { workspaceId, ...NOVEMBER, userId: owner.uid })
  assert.match(totals.error, /only see their own time/)
})

test('an owner lists everyone’s entries and can filter them', async () => {
  const all = await tool(ownerToken, 'list_time_entries', { workspaceId, ...NOVEMBER })
  assert.deepEqual(
    all.entries.map((item) => item.id),
    ['m2', 'o3', 'o2', 'm1', 'o1'],
  )
  const portal = await tool(ownerToken, 'list_time_entries', { workspaceId, ...NOVEMBER, projectId: 'portal' })
  assert.deepEqual(
    portal.entries.map((item) => item.id),
    ['o2', 'm1', 'o1'],
  )
  const marks = await tool(ownerToken, 'list_time_entries', {
    workspaceId,
    ...NOVEMBER,
    userId: member.uid,
    billable: false,
  })
  assert.deepEqual(
    marks.entries.map((item) => item.id),
    ['m2', 'm1'],
  )
})

test('pages through entries with a cursor', async () => {
  const seen = []
  let cursor
  do {
    const page = await tool(ownerToken, 'list_time_entries', { workspaceId, ...NOVEMBER, limit: 2, cursor })
    assert.ok(page.entries.length <= 2)
    seen.push(...page.entries.map((item) => item.id))
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  assert.deepEqual(seen, ['m2', 'o3', 'o2', 'm1', 'o1'])
})

test('adds up hours the way the Reports page does', async () => {
  const totals = await tool(ownerToken, 'summarize_time', { workspaceId, ...NOVEMBER })
  assert.deepEqual(totals.totals, {
    entries: 5,
    seconds: (60 + 120 + 30 + 90 + 45) * 60,
    hours: 5.75,
    billableSeconds: 180 * 60,
    billableHours: 3,
  })
  assert.equal(totals.groups, undefined)

  const byClient = await tool(ownerToken, 'summarize_time', { workspaceId, ...NOVEMBER, groupBy: 'client' })
  assert.deepEqual(
    byClient.groups.map((group) => [group.label, group.seconds, group.billableSeconds]),
    [
      ['Maple', 270 * 60, 180 * 60],
      ['No client', 75 * 60, 0],
    ],
  )
  assert.deepEqual(
    byClient.groups[0].children.map((group) => [group.label, group.seconds]),
    [['Portal', 270 * 60]],
  )

  const byUser = await tool(ownerToken, 'summarize_time', { workspaceId, ...NOVEMBER, groupBy: 'user' })
  assert.deepEqual(
    byUser.groups.map((group) => [group.label, group.hours]),
    [
      ['Olga', 3.5],
      ['Mark', 2.25],
    ],
  )

  const mine = await tool(memberToken, 'summarize_time', { workspaceId, ...NOVEMBER })
  assert.equal(mine.totals.seconds, 135 * 60)
})

test('counts days and weeks in the member’s time zone unless told otherwise', async () => {
  const warsaw = await tool(ownerToken, 'summarize_time', {
    workspaceId,
    ...NOVEMBER,
    userId: owner.uid,
    groupBy: 'day',
  })
  assert.deepEqual(
    warsaw.groups.map((group) => group.key),
    ['2026-11-02', '2026-11-04', '2026-11-05'],
  )
  const utc = await tool(ownerToken, 'summarize_time', {
    workspaceId,
    ...NOVEMBER,
    userId: owner.uid,
    groupBy: 'week',
    timeZone: 'UTC',
  })
  // In UTC the first entry falls on Sunday 1 November, the last day of the week starting 26 October.
  assert.equal(utc.timeZone, 'UTC')
  assert.deepEqual(
    utc.groups.map((group) => [group.key, group.seconds]),
    [
      ['2026-10-26', 3600],
      ['2026-11-02', 150 * 60],
    ],
  )
})

test('refuses bad ranges and time zones with a message the agent can act on', async () => {
  const cases = [
    [{ startDate: '2026-11-31', endDate: '2026-12-01' }, /real days/],
    [{ startDate: '2026-11-02', endDate: '2026-11-01' }, /not be before/],
    [{ startDate: '2025-01-01', endDate: '2026-01-02' }, /most is 366/],
    [{ ...NOVEMBER, timeZone: 'Mars/Olympus' }, /not an IANA time zone/],
  ]
  for (const [args, message] of cases) {
    const result = await tool(ownerToken, 'summarize_time', { workspaceId, ...args })
    assert.match(result.error, message)
  }
  const badCursor = await tool(ownerToken, 'list_time_entries', { workspaceId, ...NOVEMBER, cursor: 'gone' })
  assert.match(badCursor.error, /cursor/)
})
