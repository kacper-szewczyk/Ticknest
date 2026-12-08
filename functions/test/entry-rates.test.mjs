// Emulator test for billable rates: the syncTimeEntryRate trigger and the recalculateEntryRates callable. Needs
// ENABLE_INVOICING=true (functions/.env.demo-ticknest). Run with `npm run test:emulators` from the repository root.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'

const PROJECT_ID = 'demo-ticknest'

if (!process.env.FIREBASE_EMULATOR_HUB || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run this test through the Firebase emulators: npm run test:emulators')
}

const emulators = await (await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)).json()
const AUTH_URL = `http://${emulators.auth.host}:${emulators.auth.port}`
const FUNCTIONS_URL = `http://${emulators.functions.host}:${emulators.functions.port}`

const app = initializeApp({ projectId: PROJECT_ID }, 'entry-rates-test')
const db = getFirestore(app)
const HOUR = 60 * 60 * 1000
// 2026-03-02 09:00 UTC, a Monday.
const BASE = Date.UTC(2026, 2, 2, 9)

let workspaceRef
let owner
let member
let manager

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

async function recalculate(user, data) {
  const response = await fetch(`${FUNCTIONS_URL}/${PROJECT_ID}/europe-west1/recalculateEntryRates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.idToken}` },
    body: JSON.stringify({
      data: {
        workspaceId: workspaceRef.id,
        startDay: '2026-03-01',
        endDay: '2026-03-31',
        timezone: 'UTC',
        userId: null,
        clientId: null,
        projectId: null,
        apply: false,
        ...data,
      },
    }),
  })
  const body = await response.json()
  return body.error ? { ok: false, status: body.error.status } : { ok: true, ...body.result }
}

function rate(id, data) {
  return workspaceRef
    .collection('rates')
    .doc(id)
    .set({ ...data, updatedBy: owner.uid, updatedAt: FieldValue.serverTimestamp() })
}

async function writeEntry(id, { userId = member.uid, startHour = 0, hours = 1, billable = true, ...rest } = {}) {
  await workspaceRef
    .collection('timeEntries')
    .doc(id)
    .set({
      userId,
      userDisplayName: 'Member',
      description: 'Work',
      clientId: 'acme',
      clientName: 'Acme',
      projectId: 'site',
      projectName: 'Website',
      taskId: null,
      taskName: null,
      billable,
      startAt: Timestamp.fromMillis(BASE + startHour * HOUR),
      endAt: Timestamp.fromMillis(BASE + (startHour + hours) * HOUR),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      ...rest,
    })
}

/** Waits for the trigger: until `check` passes on the entry's amount document (or its absence). */
async function waitForRate(entryId, check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = (await workspaceRef.collection('entryRates').doc(entryId).get()).data()
    if (check(last)) return last
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  assert.fail(`The entry amount did not settle: ${JSON.stringify(last)}`)
}

before(async () => {
  owner = await signUp()
  member = await signUp()
  manager = await signUp()
  workspaceRef = db.collection('workspaces').doc()
  const now = FieldValue.serverTimestamp()
  await workspaceRef.set({ name: 'Rates', ownerUid: owner.uid, weekStartsOn: 1, createdAt: now, updatedAt: now })
  for (const [user, role] of [
    [owner, 'owner'],
    [member, 'member'],
    [manager, 'manager'],
  ]) {
    await workspaceRef
      .collection('members')
      .doc(user.uid)
      .set({
        uid: user.uid,
        email: `${role}@example.test`,
        displayName: role,
        role,
        status: 'active',
        joinedAt: now,
      })
  }
  await workspaceRef
    .collection('clients')
    .doc('acme')
    .set({
      name: 'Acme',
      archived: false,
      billing: { buyerType: 'person', country: 'DE', currency: 'EUR' },
      createdAt: now,
      updatedAt: now,
    })
  await workspaceRef.collection('projects').doc('site').set({
    name: 'Website',
    clientId: 'acme',
    description: '',
    color: '#2563eb',
    estimateMinutes: null,
    archived: false,
    createdAt: now,
    updatedAt: now,
  })
  await rate('workspace', { level: 'workspace', currency: 'PLN', hourlyRateMinor: 10000 })
  await rate('project_site', { level: 'project', projectId: 'site', hourlyRateMinor: 15000 })
  await rate(`memberProject_${member.uid}_site`, {
    level: 'memberProject',
    userId: member.uid,
    projectId: 'site',
    hourlyRateMinor: 20000,
  })
  // The rules tests that run first write thousands of entries, and each queues a trigger run in the emulator. Wait
  // until a probe entry, outside the month the tests use, has its amount, so the timeouts below measure this test.
  await writeEntry('warm-up', {
    startAt: Timestamp.fromMillis(BASE - 40 * 24 * HOUR),
    endAt: Timestamp.fromMillis(BASE - 40 * 24 * HOUR + HOUR),
  })
  await waitForRate('warm-up', (data) => data?.amountMinor === 20000, 180_000)
})

after(async () => {
  await deleteApp(app)
})

test('a completed billable entry gets the most specific rate in its client currency', async () => {
  await writeEntry('member-1', { hours: 1.5 })
  const amount = await waitForRate('member-1', (data) => data?.amountMinor === 30000)
  assert.equal(amount.hourlyRateMinor, 20000)
  assert.equal(amount.currency, 'EUR')
  assert.equal(amount.source, 'memberProject')
  assert.equal(amount.durationSeconds, 5400)

  await writeEntry('manager-1', { userId: manager.uid, startHour: 2 })
  const managerAmount = await waitForRate('manager-1', (data) => data?.amountMinor === 15000)
  assert.equal(managerAmount.source, 'project')
})

test('a later rate change keeps past amounts, and an edit keeps the saved rate', async () => {
  await writeEntry('member-2', { startHour: 4 })
  await waitForRate('member-2', (data) => data?.amountMinor === 20000)
  await rate(`memberProject_${member.uid}_site`, {
    level: 'memberProject',
    userId: member.uid,
    projectId: 'site',
    hourlyRateMinor: 30000,
  })
  await workspaceRef
    .collection('timeEntries')
    .doc('member-2')
    .update({ endAt: Timestamp.fromMillis(BASE + 6 * HOUR) })
  const amount = await waitForRate('member-2', (data) => data?.durationSeconds === 7200)
  assert.equal(amount.hourlyRateMinor, 20000)
  assert.equal(amount.amountMinor, 40000)
  await rate(`memberProject_${member.uid}_site`, {
    level: 'memberProject',
    userId: member.uid,
    projectId: 'site',
    hourlyRateMinor: 20000,
  })
})

test('running, non-billable and deleted entries have no amount', async () => {
  await writeEntry('running', { startHour: 8, endAt: null })
  await writeEntry('non-billable', { startHour: 9, billable: false })
  await writeEntry('to-delete', { startHour: 10 })
  await waitForRate('to-delete', (data) => data?.amountMinor === 20000)
  await workspaceRef.collection('timeEntries').doc('to-delete').update({ billable: false })
  await waitForRate('to-delete', (data) => data === undefined)
  assert.equal((await workspaceRef.collection('entryRates').doc('running').get()).exists, false)
  assert.equal((await workspaceRef.collection('entryRates').doc('non-billable').get()).exists, false)
})

test('only owners and managers can recalculate amounts', async () => {
  const refused = await recalculate(member, { mode: 'reapply' })
  assert.deepEqual(refused, { ok: false, status: 'PERMISSION_DENIED' })
  const invalid = await recalculate(manager, { mode: 'discount', percent: 0 })
  assert.deepEqual(invalid, { ok: false, status: 'INVALID_ARGUMENT' })
})

test('a discount is previewed, then applied to the saved rates of the matching entries', async () => {
  const original = (await workspaceRef.collection('entryRates').doc('member-1').get()).data()
  const preview = await recalculate(manager, { mode: 'discount', percent: 10, userId: member.uid })
  assert.equal(preview.ok, true, JSON.stringify(preview))
  assert.equal(preview.entryCount, 2)
  assert.equal(preview.changedCount, 2)
  assert.deepEqual(preview.before, [{ currency: 'EUR', amountMinor: 70000 }])
  assert.deepEqual(preview.after, [{ currency: 'EUR', amountMinor: 63000 }])
  assert.deepEqual((await workspaceRef.collection('entryRates').doc('member-1').get()).data(), original)

  const applied = await recalculate(manager, { mode: 'discount', percent: 10, userId: member.uid, apply: true })
  assert.equal(applied.changedCount, 2)
  const discounted = (await workspaceRef.collection('entryRates').doc('member-1').get()).data()
  assert.equal(discounted.hourlyRateMinor, 18000)
  assert.equal(discounted.amountMinor, 27000)
  assert.equal(discounted.discountPercent, 10)
  assert.equal(discounted.source, 'memberProject')
})

test('a one-off rate and reapplying the current rates', async () => {
  const setRate = await recalculate(owner, { mode: 'rate', hourlyRateMinor: 5000, projectId: 'site', apply: true })
  assert.equal(setRate.entryCount, 3)
  const manual = (await workspaceRef.collection('entryRates').doc('manager-1').get()).data()
  assert.equal(manual.source, 'manual')
  assert.equal(manual.amountMinor, 5000)

  const reapplied = await recalculate(owner, { mode: 'reapply', apply: true })
  assert.deepEqual(reapplied.after, [{ currency: 'EUR', amountMinor: 85000 }])
  const restored = (await workspaceRef.collection('entryRates').doc('member-1').get()).data()
  assert.equal(restored.hourlyRateMinor, 20000)
  assert.equal(restored.discountPercent, null)
})
