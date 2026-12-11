// Emulator test for invoices in Fakturownia: connecting, previewing, creating, change tracking, corrections. A local
// mock stands in for Fakturownia: FAKTUROWNIA_URL_TEMPLATE in functions/.env.demo-ticknest points the Functions at it.
// invoicing-connectors.test.mjs covers what every connector shares, such as one connected tool at a time.
// Needs ENABLE_INVOICING=true. Run with `npm run test:emulators` from the repository root.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { after, before, test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'

const PROJECT_ID = 'demo-ticknest'
const MOCK_PORT = 4599
const VALID_TOKEN = 'valid-token-1234'

if (!process.env.FIREBASE_EMULATOR_HUB || !process.env.FIRESTORE_EMULATOR_HOST) {
  throw new Error('Run this test through the Firebase emulators: npm run test:emulators')
}

const emulators = await (await fetch(`http://${process.env.FIREBASE_EMULATOR_HUB}/emulators`)).json()
const AUTH_URL = `http://${emulators.auth.host}:${emulators.auth.port}`
const FUNCTIONS_URL = `http://${emulators.functions.host}:${emulators.functions.port}`

const app = initializeApp({ projectId: PROJECT_ID }, 'fakturownia-test')
const db = getFirestore(app)
const HOUR = 60 * 60 * 1000
// 2026-04-06 09:00 UTC, a Monday.
const BASE = Date.UTC(2026, 3, 6, 9)

// ---------------------------------------------------------------------------------------------------------------------
// Mock Fakturownia

const mock = { posts: [], nextPostError: null, nextId: 100 }

const server = createServer((request, response) => {
  let raw = ''
  request.on('data', (chunk) => (raw += chunk))
  request.on('end', () => {
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    if (request.headers.authorization !== `Bearer ${VALID_TOKEN}`) return send(401, { code: 'error', message: 'x' })
    const path = new URL(request.url, 'http://mock').pathname
    if (request.method === 'GET' && path === '/acme/invoices.json') return send(200, [])
    const single = /^\/acme\/invoices\/(\d+)\.json$/.exec(path)
    if (request.method === 'GET' && single) {
      return send(200, {
        id: Number(single[1]),
        number: 'FV 1/04/2026',
        gov_status: 'ok',
        gov_id: 'KSEF-1',
        client_id: 77,
        buyer_name: 'Acme as invoiced',
        buyer_tax_no: '5252445767',
        buyer_company: true,
        buyer_email: null,
      })
    }
    if (request.method === 'POST' && path === '/acme/invoices.json') {
      const body = JSON.parse(raw)
      mock.posts.push(body.invoice)
      if (mock.nextPostError) {
        const error = mock.nextPostError
        mock.nextPostError = null
        return send(error.status, error.body)
      }
      const id = mock.nextId++
      const prefix = body.invoice.kind === 'correction' ? 'FK' : 'FV'
      return send(201, { id, number: `${prefix} ${id}/04/2026`, token: `tok${id}`, gov_status: null })
    }
    return send(404, { code: 'error', message: 'not found' })
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Helpers

let workspaceRef
let owner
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

async function call(user, name, data) {
  const response = await fetch(`${FUNCTIONS_URL}/${PROJECT_ID}/europe-west1/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${user.idToken}` },
    body: JSON.stringify({ data: { workspaceId: workspaceRef.id, ...data } }),
  })
  const body = await response.json()
  return body.error
    ? { ok: false, status: body.error.status, details: body.error.details }
    : { ok: true, ...body.result }
}

function invoiceDraft(overrides = {}) {
  return {
    clientId: 'acme',
    startDay: '2026-04-01',
    endDay: '2026-04-30',
    timezone: 'UTC',
    grouping: 'project',
    kind: 'vat',
    taxRate: '23',
    singleLineName: 'Services',
    noProjectName: 'Other work',
    ...overrides,
  }
}

async function writeEntry(id, { startHour = 0, hours = 1, clientId = 'acme', ...rest } = {}) {
  await workspaceRef
    .collection('timeEntries')
    .doc(id)
    .set({
      userId: owner.uid,
      userDisplayName: 'Owner',
      description: 'Work',
      clientId,
      clientName: 'Acme',
      projectId: 'site',
      projectName: 'Website',
      taskId: null,
      taskName: null,
      billable: true,
      startAt: Timestamp.fromMillis(BASE + startHour * HOUR),
      endAt: Timestamp.fromMillis(BASE + (startHour + hours) * HOUR),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      ...rest,
    })
}

async function waitFor(read, check, what, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  let last
  while (Date.now() < deadline) {
    last = await read()
    if (check(last)) return last
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  assert.fail(`${what} did not settle: ${JSON.stringify(last)}`)
}

const rateOf = (id) => async () => (await workspaceRef.collection('entryRates').doc(id).get()).data()
const invoicedOf = (id) => async () => (await workspaceRef.collection('invoicedEntries').doc(id).get()).data()

before(async () => {
  await new Promise((resolve) => server.listen(MOCK_PORT, '127.0.0.1', resolve))
  owner = await signUp()
  manager = await signUp()
  workspaceRef = db.collection('workspaces').doc()
  const now = FieldValue.serverTimestamp()
  await workspaceRef.set({ name: 'Invoices', ownerUid: owner.uid, weekStartsOn: 1, createdAt: now, updatedAt: now })
  for (const [user, role] of [
    [owner, 'owner'],
    [manager, 'manager'],
  ]) {
    await workspaceRef
      .collection('members')
      .doc(user.uid)
      .set({ uid: user.uid, email: `${role}@example.test`, displayName: role, role, status: 'active', joinedAt: now })
  }
  await workspaceRef
    .collection('clients')
    .doc('acme')
    .set({
      name: 'Acme',
      archived: false,
      billing: {
        buyerType: 'company',
        legalName: 'Acme Sp. z o.o.',
        taxIdKind: 'nip',
        taxId: '5252445767',
        street: 'Prosta 1',
        postcode: '00-001',
        city: 'Warszawa',
        country: 'PL',
        email: 'billing@acme.test',
        currency: '',
      },
      createdAt: now,
      updatedAt: now,
    })
  await workspaceRef.collection('clients').doc('incomplete').set({ name: 'No data', archived: false, createdAt: now })
  const rate = (id, data) =>
    workspaceRef
      .collection('rates')
      .doc(id)
      .set({ ...data, updatedBy: owner.uid, updatedAt: now })
  await rate('workspace', { level: 'workspace', currency: 'PLN', hourlyRateMinor: 10000 })
  await rate('project_site', { level: 'project', projectId: 'site', hourlyRateMinor: 15000 })

  await writeEntry('e1', { startHour: 0, hours: 2 })
  await writeEntry('e2', { startHour: 24, hours: 1.5 })
  await writeEntry('e3', { startHour: 48, hours: 1, projectId: null, projectName: null })
  await writeEntry('e4', { startHour: 72, hours: 1, clientId: 'incomplete' })
  for (const id of ['e1', 'e2', 'e3', 'e4']) await waitFor(rateOf(id), (data) => data?.amountMinor > 0, id, 180_000)
})

after(async () => {
  server.close()
  await deleteApp(app)
})

// ---------------------------------------------------------------------------------------------------------------------

const connect = (user, credentials) => call(user, 'connectInvoicing', { connectorId: 'fakturownia', credentials })

test('only the owner can connect, and a wrong token is refused', async () => {
  const asManager = await connect(manager, { subdomain: 'acme', apiToken: VALID_TOKEN })
  assert.equal(asManager.status, 'PERMISSION_DENIED')

  const wrong = await connect(owner, { subdomain: 'acme', apiToken: 'wrong-token-0000' })
  assert.equal(wrong.ok, false)
  assert.equal(wrong.details.reason, 'connector.unauthorized')
  assert.equal(wrong.details.connector, 'Fakturownia')

  const badHost = await connect(owner, { subdomain: 'evil.example.com', apiToken: VALID_TOKEN })
  assert.equal(badHost.status, 'INVALID_ARGUMENT')

  // The callable of earlier versions, kept for tabs opened before an update, takes the fields at the top level.
  const legacy = await call(owner, 'connectFakturownia', { subdomain: 'evil.example.com', apiToken: VALID_TOKEN })
  assert.equal(legacy.status, 'INVALID_ARGUMENT')

  const connected = await connect(owner, { subdomain: 'https://acme.fakturownia.pl', apiToken: VALID_TOKEN })
  assert.equal(connected.ok, true, JSON.stringify(connected))
  const integration = (await workspaceRef.collection('integrations').doc('fakturownia').get()).data()
  assert.equal(integration.provider, 'fakturownia')
  assert.equal(integration.accountLabel, 'acme.fakturownia.pl')
  assert.equal(integration.last4, '1234')
  assert.equal(integration.apiToken, undefined)
  const secret = (await workspaceRef.collection('integrationSecrets').doc('fakturownia').get()).data()
  assert.equal(secret.apiToken, VALID_TOKEN)
})

test('the preview flags a client without billing details', async () => {
  const preview = await call(owner, 'previewInvoice', invoiceDraft({ clientId: 'incomplete' }))
  assert.equal(preview.ok, true, JSON.stringify(preview))
  assert.deepEqual(preview.missing, ['billingDetails'])
  const created = await call(owner, 'createInvoice', {
    ...invoiceDraft({ clientId: 'incomplete' }),
    entryIds: preview.entryIds,
  })
  assert.equal(created.details.reason, 'missingBilling')
  assert.equal(mock.posts.length, 0)
})

test('an invoice matches its preview and its entries are not invoiced twice', async () => {
  const preview = await call(owner, 'previewInvoice', invoiceDraft())
  assert.equal(preview.ok, true, JSON.stringify(preview))
  assert.equal(preview.currency, 'PLN')
  assert.deepEqual(preview.missing, [])
  assert.deepEqual(
    preview.lines.map((line) => [line.name, line.quantityHundredths, line.priceNetMinor, line.totalNetMinor]),
    [
      ['Other work', 100, 10000, 10000],
      ['Website', 350, 15000, 52500],
    ],
  )
  assert.deepEqual(preview.entryIds, ['e1', 'e2', 'e3'])

  const stale = await call(owner, 'createInvoice', { ...invoiceDraft(), entryIds: ['e1'] })
  assert.equal(stale.details.reason, 'previewChanged')

  const created = await call(owner, 'createInvoice', { ...invoiceDraft(), entryIds: preview.entryIds })
  assert.equal(created.ok, true, JSON.stringify(created))
  const posted = mock.posts.at(-1)
  assert.equal(posted.kind, 'vat')
  assert.equal(posted.number, null)
  assert.equal(posted.currency, 'PLN')
  assert.equal(posted.sell_date, '2026-04-30')
  assert.equal(posted.buyer_name, 'Acme Sp. z o.o.')
  assert.equal(posted.buyer_tax_no, '5252445767')
  assert.deepEqual(
    posted.positions.map((position) => [
      position.name,
      position.quantity,
      position.price_net,
      position.total_price_net,
      position.total_price_gross,
      position.tax,
    ]),
    [
      ['Other work', '1.00', '100.00', '100.00', '123.00', '23'],
      ['Website', '3.50', '150.00', '525.00', '645.75', '23'],
    ],
  )

  const invoice = (await workspaceRef.collection('invoices').doc(created.invoiceId).get()).data()
  assert.equal(invoice.status, 'issued')
  assert.equal(invoice.provider, 'fakturownia')
  assert.equal(invoice.externalId, Number(created.externalId))
  assert.equal(invoice.url, `https://acme.fakturownia.pl/invoice/tok${invoice.externalId}`)
  assert.equal(invoice.number, created.number)
  assert.equal(invoice.totalNetMinor, 62500)
  const invoiced = await invoicedOf('e1')()
  assert.equal(invoiced.status, 'ok')
  assert.equal(invoiced.provider, 'fakturownia')
  assert.equal(invoiced.invoiceNumber, created.number)

  const again = await call(owner, 'previewInvoice', invoiceDraft())
  assert.deepEqual(again.entryIds, [])
  assert.equal(again.skipped.invoiced, 3)

  const refreshed = await call(owner, 'refreshInvoice', { invoiceId: created.invoiceId })
  assert.equal(refreshed.govStatus, 'ok')
})

test('Fakturownia validation errors are passed on and nothing is recorded', async () => {
  await writeEntry('e5', { startHour: 96, hours: 1 })
  await waitFor(rateOf('e5'), (data) => data?.amountMinor > 0, 'e5')
  const preview = await call(owner, 'previewInvoice', invoiceDraft())
  assert.deepEqual(preview.entryIds, ['e5'])
  mock.nextPostError = { status: 422, body: { code: 'error', message: { buyer_tax_no: ['jest nieprawidłowy'] } } }
  const failed = await call(owner, 'createInvoice', { ...invoiceDraft(), entryIds: preview.entryIds })
  assert.equal(failed.details.reason, 'connector.validation')
  assert.deepEqual(failed.details.messages, ['buyer_tax_no: jest nieprawidłowy'])
  assert.equal(await invoicedOf('e5')(), undefined)
  const retried = await call(owner, 'previewInvoice', invoiceDraft())
  assert.deepEqual(retried.entryIds, ['e5'])

  // An account without company details has no seller, which gets its own reason.
  mock.nextPostError = { status: 422, body: { code: 'error', message: { seller_name: ['- pole nie może być puste'] } } }
  const noSeller = await call(owner, 'createInvoice', { ...invoiceDraft(), entryIds: preview.entryIds })
  assert.equal(noSeller.details.reason, 'connector.noSeller')
  assert.equal(await invoicedOf('e5')(), undefined)
})

test('an edited invoiced entry is flagged, and a correction invoice bills the change', async () => {
  const invoices = await workspaceRef.collection('invoices').where('kind', '==', 'vat').get()
  const invoiceId = invoices.docs[0].id

  // e1 goes from 2 h to 1 h; e3 is deleted.
  await workspaceRef
    .collection('timeEntries')
    .doc('e1')
    .update({ endAt: Timestamp.fromMillis(BASE + HOUR) })
  await workspaceRef.collection('timeEntries').doc('e3').delete()
  await waitFor(invoicedOf('e1'), (data) => data?.status === 'changed', 'e1 change')
  await waitFor(invoicedOf('e3'), (data) => data?.status === 'changed', 'e3 change')
  const invoice = await waitFor(
    async () => (await workspaceRef.collection('invoices').doc(invoiceId).get()).data(),
    (data) => data?.changedCount === 2,
    'changed count',
  )
  assert.equal(invoice.changedCount, 2)

  const asManager = await call(manager, 'correctInvoice', { invoiceId, reason: 'x', timezone: 'UTC' })
  assert.equal(asManager.status, 'PERMISSION_DENIED')
  // Fakturownia takes no kind of reason and cannot send a correction to KSeF.
  for (const option of [{ reasonKind: 'mistake' }, { sendToKsef: true }]) {
    const refused = await call(owner, 'correctInvoice', { invoiceId, reason: 'x', timezone: 'UTC', ...option })
    assert.equal(refused.details?.reason, 'notSupported', JSON.stringify(refused))
  }

  const corrected = await call(owner, 'correctInvoice', {
    invoiceId,
    reason: 'Fewer hours',
    timezone: 'UTC',
  })
  assert.equal(corrected.ok, true, JSON.stringify(corrected))
  const posted = mock.posts.at(-1)
  assert.equal(posted.kind, 'correction')
  assert.equal(posted.correction_reason, 'Fewer hours')
  assert.equal(typeof posted.invoice_id, 'number')
  // The buyer is repeated from the corrected invoice as Fakturownia stored it.
  assert.equal(posted.client_id, 77)
  assert.equal(posted.buyer_name, 'Acme as invoiced')
  assert.equal(posted.buyer_company, true)
  assert.equal('buyer_email' in posted, false)
  assert.deepEqual(
    posted.positions.map((position) => [
      position.name,
      position.quantity,
      position.total_price_gross,
      position.correction_before_attributes.quantity,
      position.correction_before_attributes.total_price_gross,
      position.correction_after_attributes.quantity,
      position.correction_after_attributes.total_price_gross,
    ]),
    [
      ['Other work', '-1.00', '-123.00', '1.00', '123.00', '0.00', '0.00'],
      ['Website', '-1.00', '-184.50', '3.50', '645.75', '2.50', '461.25'],
    ],
  )

  const e1 = await invoicedOf('e1')()
  assert.equal(e1.status, 'ok')
  assert.equal(e1.billedDurationSeconds, 3600)
  assert.equal(await invoicedOf('e3')(), undefined)
  const afterCorrection = (await workspaceRef.collection('invoices').doc(invoiceId).get()).data()
  assert.equal(afterCorrection.changedCount, 0)
  assert.equal(afterCorrection.totalNetMinor, 37500)
  const correction = (await workspaceRef.collection('invoices').doc(corrected.correction.invoiceId).get()).data()
  assert.equal(correction.kind, 'correction')
  assert.equal(correction.totalNetMinor, -25000)
})

test('ignored changes stay ignored until the entry changes again', async () => {
  const invoices = await workspaceRef.collection('invoices').where('kind', '==', 'vat').get()
  const invoiceId = invoices.docs[0].id
  await workspaceRef
    .collection('timeEntries')
    .doc('e2')
    .update({ endAt: Timestamp.fromMillis(BASE + 24 * HOUR + 2 * HOUR) })
  await waitFor(invoicedOf('e2'), (data) => data?.status === 'changed', 'e2 change')

  const ignored = await call(owner, 'ignoreInvoiceEntryChanges', { invoiceId })
  assert.equal(ignored.ignoredCount, 1)
  assert.equal((await invoicedOf('e2')()).status, 'ignored')

  await workspaceRef
    .collection('timeEntries')
    .doc('e2')
    .update({ endAt: Timestamp.fromMillis(BASE + 24 * HOUR + 1.5 * HOUR) })
  await waitFor(invoicedOf('e2'), (data) => data?.status === 'ok', 'e2 revert')
})

test('disconnecting removes the token but keeps the invoices', async () => {
  const result = await call(owner, 'disconnectInvoicing', { connectorId: 'fakturownia' })
  assert.equal(result.ok, true)
  assert.equal((await workspaceRef.collection('integrationSecrets').doc('fakturownia').get()).exists, false)
  assert.equal((await workspaceRef.collection('integrations').doc('fakturownia').get()).exists, false)
  assert.equal((await workspaceRef.collection('invoices').get()).empty, false)
  const preview = await call(owner, 'previewInvoice', invoiceDraft())
  assert.equal(preview.ok, true)
  const created = await call(owner, 'createInvoice', { ...invoiceDraft(), entryIds: preview.entryIds })
  assert.equal(created.details.reason, 'notConnected')
})
