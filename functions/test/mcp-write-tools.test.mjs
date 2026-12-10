// Emulator test for the MCP write tools: time entries, the timer and the catalog, for each role. Run with
// `npm run test:emulators` from the repository root; functions/.env.demo-ticknest turns the MCP server on.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase-admin/app'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { callable, connect, PROJECT_ID, rpc, signUp, tool } from './mcpClient.mjs'

const app = initializeApp({ projectId: PROJECT_ID }, 'mcp-write-tools-test')
const db = getFirestore(app)

let owner
let manager
let member
let ownerToken
let managerToken
let memberToken
let workspaceId

const entryDoc = async (id) => (await db.doc(`workspaces/${workspaceId}/timeEntries/${id}`).get()).data()
const activeTimer = async (uid) => (await db.doc(`workspaces/${workspaceId}/activeTimers/${uid}`).get()).data()

async function seed() {
  const now = FieldValue.serverTimestamp()
  const workspace = db.collection('workspaces').doc()
  workspaceId = workspace.id
  await workspace.set({ name: 'Acme', ownerUid: owner.uid, weekStartsOn: 1, createdAt: now, updatedAt: now })
  const people = [
    [owner, 'owner', 'Olga'],
    [manager, 'manager', 'Mia'],
    [member, 'member', 'Mark'],
  ]
  for (const [person, role, displayName] of people) {
    await workspace
      .collection('members')
      .doc(person.uid)
      .set({
        uid: person.uid,
        email: `${displayName.toLowerCase()}@example.test`,
        displayName,
        role,
        status: 'active',
        timezone: 'Europe/Warsaw',
        joinedAt: now,
      })
  }
  const add = (group, id, data) =>
    workspace
      .collection(group)
      .doc(id)
      .set({ ...data, createdAt: now, updatedAt: now })
  await add('clients', 'maple', { name: 'Maple', archived: false })
  await add('clients', 'oak', { name: 'Oak', archived: false })
  await add('clients', 'old', { name: 'Old Client', archived: true })
  const project = { description: '', color: '#000000', estimateMinutes: null }
  await add('projects', 'portal', { ...project, name: 'Portal', clientId: 'maple', archived: false })
  await add('projects', 'internal', { ...project, name: 'Internal', clientId: null, archived: false })
  await add('projects', 'legacy', { ...project, name: 'Legacy', clientId: null, archived: true })
  await add('tasks', 'design', {
    name: 'Design',
    projectId: 'portal',
    estimateMinutes: null,
    billable: true,
    archived: false,
  })
  await add('tasks', 'admin', {
    name: 'Admin',
    projectId: 'internal',
    estimateMinutes: null,
    billable: false,
    archived: false,
  })
}

before(async () => {
  owner = await signUp()
  manager = await signUp()
  member = await signUp()
  await seed()
  ownerToken = await connect(owner)
  managerToken = await connect(manager)
  memberToken = await connect(member)
})

after(async () => {
  await deleteApp(app)
})

const WRITE_TOOLS = {
  log_time_entry: false,
  edit_time_entry: true,
  start_timer: false,
  continue_time_entry: false,
  update_timer: true,
  stop_timer: false,
  create_client: false,
  update_client: true,
  create_project: false,
  update_project: true,
  create_task: false,
  update_task: true,
}

test('lists the write tools, marking the ones that change existing data', async () => {
  const { tools } = await rpc(memberToken, 'tools/list', {})
  for (const [name, destructive] of Object.entries(WRITE_TOOLS)) {
    const listed = tools.find((item) => item.name === name)
    assert.ok(listed, `${name} is listed`)
    assert.equal(listed.annotations?.readOnlyHint, false, `${name} writes`)
    assert.equal(listed.annotations?.destructiveHint, destructive, `${name} destructiveHint`)
  }
  assert.ok(!tools.some((item) => item.name.startsWith('delete')), 'nothing deletes')
})

test('logs an entry that looks like one saved in the app', async () => {
  const result = await tool(memberToken, 'log_time_entry', {
    workspaceId,
    start: '2026-11-10 09:00',
    end: '2026-11-10 10:30',
    taskId: 'design',
    description: '  Design review  ',
  })
  assert.equal(result.timeZone, 'Europe/Warsaw')
  const { entry } = result
  assert.deepEqual(
    [entry.clientId, entry.projectId, entry.taskId, entry.taskName, entry.billable],
    ['maple', 'portal', 'design', 'Design', true],
    'a task brings its project, client and billable default',
  )
  assert.equal(entry.description, 'Design review')
  assert.equal(entry.start, '2026-11-10 09:00')
  assert.equal(entry.startAt, '2026-11-10T08:00:00.000Z')
  assert.equal(entry.hours, 1.5)

  const { entryId } = await callable(member, 'saveManualTimeEntry', {
    workspaceId,
    entryId: null,
    description: 'Design review',
    clientId: 'maple',
    projectId: 'portal',
    taskId: 'design',
    billable: true,
    startAt: Date.parse('2026-11-11T08:00:00Z'),
    endAt: Date.parse('2026-11-11T09:30:00Z'),
  })
  const fromMcp = await entryDoc(entry.id)
  const fromApp = await entryDoc(entryId)
  assert.deepEqual(Object.keys(fromMcp).sort(), Object.keys(fromApp).sort())
  // The two entries cover different days, so only their timestamps differ.
  const TIMES = new Set(['startAt', 'endAt', 'createdAt', 'updatedAt'])
  const comparable = (data) => Object.fromEntries(Object.entries(data).filter(([key]) => !TIMES.has(key)))
  assert.deepEqual(comparable(fromMcp), comparable(fromApp))
  assert.equal(fromMcp.userId, member.uid)
})

test('refuses entries the app would refuse, with messages an agent can act on', async () => {
  const log = (args) => tool(memberToken, 'log_time_entry', { workspaceId, ...args })
  const day = { start: '2026-11-12 09:00', end: '2026-11-12 10:00' }
  assert.equal((await log(day)).error, undefined)
  assert.match((await log({ start: '2026-11-12 09:30', end: '2026-11-12 11:00' })).error, /overlaps another entry/)
  assert.match((await log({ start: '2026-11-13 10:00', end: '2026-11-13 09:00' })).error, /must be later/)
  assert.match((await log({ start: '13/11/2026 10:00', end: '2026-11-13 11:00' })).error, /YYYY-MM-DD HH:mm/)
  assert.match((await log({ start: '2026-03-29 02:30', end: '2026-03-29 04:00' })).error, /does not exist/)
  const other = { start: '2026-11-14 09:00', end: '2026-11-14 10:00' }
  assert.match((await log({ ...other, clientId: 'old' })).error, /Old Client is archived/)
  assert.match((await log({ ...other, projectId: 'legacy' })).error, /Legacy is archived/)
  assert.match((await log({ ...other, projectId: 'nope' })).error, /no project with ID nope/)
  assert.match((await log({ ...other, taskId: 'design', projectId: 'internal' })).error, /another project/)
  assert.match((await log({ ...other, projectId: 'portal', clientId: 'oak' })).error, /another client/)
  assert.match((await tool(memberToken, 'log_time_entry', { workspaceId: 'nope', ...other })).error, /not a member/)
})

test('edits only the fields given', async () => {
  const { entry } = await tool(memberToken, 'log_time_entry', {
    workspaceId,
    start: '2026-11-16 09:00',
    end: '2026-11-16 10:00',
    projectId: 'internal',
    description: 'Planning',
  })
  const renamed = await tool(memberToken, 'edit_time_entry', {
    workspaceId,
    entryId: entry.id,
    description: 'Sprint planning',
  })
  assert.equal(renamed.entry.description, 'Sprint planning')
  assert.equal(renamed.entry.start, '2026-11-16 09:00')
  assert.equal(renamed.entry.projectId, 'internal')

  const longer = await tool(memberToken, 'edit_time_entry', {
    workspaceId,
    entryId: entry.id,
    end: '2026-11-16T10:30:00+01:00',
    taskId: 'admin',
  })
  assert.equal(longer.entry.end, '2026-11-16 10:30')
  assert.equal(longer.entry.taskName, 'Admin')
  assert.equal(longer.entry.description, 'Sprint planning')

  // A new project without the task drops the task, and brings its client.
  const moved = await tool(memberToken, 'edit_time_entry', { workspaceId, entryId: entry.id, projectId: 'portal' })
  assert.deepEqual([moved.entry.clientId, moved.entry.projectId, moved.entry.taskId], ['maple', 'portal', null])
})

test('edits other people’s entries only as the owner', async () => {
  const { entry: ownerEntry } = await tool(ownerToken, 'log_time_entry', {
    workspaceId,
    start: '2026-11-17 09:00',
    end: '2026-11-17 10:00',
  })
  const { entry: memberEntry } = await tool(memberToken, 'log_time_entry', {
    workspaceId,
    start: '2026-11-17 09:00',
    end: '2026-11-17 10:00',
  })
  const memberResult = await tool(memberToken, 'edit_time_entry', {
    workspaceId,
    entryId: ownerEntry.id,
    description: 'Mine now',
  })
  assert.match(memberResult.error, /no time entry with ID .* that you can see/)
  const managerResult = await tool(managerToken, 'edit_time_entry', {
    workspaceId,
    entryId: memberEntry.id,
    description: 'Changed by the manager',
  })
  assert.match(managerResult.error, /only edit your own/)
  const ownerResult = await tool(ownerToken, 'edit_time_entry', {
    workspaceId,
    entryId: memberEntry.id,
    description: 'Fixed by the owner',
  })
  assert.equal(ownerResult.entry.description, 'Fixed by the owner')
  assert.equal((await entryDoc(memberEntry.id)).userId, member.uid)
})

test('runs a timer the way the timer bar does', async () => {
  const idle = await tool(memberToken, 'get_timer', { workspaceId })
  assert.equal(idle.running, false)

  const { timer } = await tool(memberToken, 'start_timer', { workspaceId, projectId: 'portal', description: 'Call' })
  assert.equal(timer.running, true)
  assert.deepEqual([timer.clientId, timer.projectId, timer.taskId, timer.billable], ['maple', 'portal', null, false])
  const stored = await entryDoc(timer.id)
  assert.deepEqual(Object.keys(stored).sort(), [
    'billable',
    'clientId',
    'clientName',
    'createdAt',
    'description',
    'endAt',
    'projectId',
    'projectName',
    'startAt',
    'startTimeZone',
    'taskId',
    'taskName',
    'updatedAt',
    'userDisplayName',
    'userId',
  ])
  assert.equal(stored.startTimeZone, 'Europe/Warsaw')
  assert.equal((await activeTimer(member.uid)).entryId, timer.id)

  const running = await tool(memberToken, 'get_timer', { workspaceId })
  assert.equal(running.running, true)
  assert.equal(running.timer.id, timer.id)
  assert.ok(Date.parse(running.timer.autoStopAt) > Date.now())

  assert.match((await tool(memberToken, 'start_timer', { workspaceId })).error, /already have a running timer/)

  const updated = await tool(memberToken, 'update_timer', { workspaceId, taskId: 'design' })
  assert.deepEqual(
    [updated.timer.taskName, updated.timer.billable, updated.timer.description],
    ['Design', true, 'Call'],
  )

  const stopped = await tool(memberToken, 'stop_timer', { workspaceId })
  assert.equal(stopped.entry.id, timer.id)
  assert.equal(stopped.entry.running, false)
  assert.ok(stopped.entry.endAt)
  assert.equal(await activeTimer(member.uid), undefined)
  assert.equal((await tool(memberToken, 'get_timer', { workspaceId })).running, false)
  assert.match((await tool(memberToken, 'stop_timer', { workspaceId })).error, /no running timer/)
  assert.match((await tool(memberToken, 'update_timer', { workspaceId, description: 'x' })).error, /no running timer/)
})

test('starts a timer in the time zone given', async () => {
  const { timer } = await tool(memberToken, 'start_timer', { workspaceId, timeZone: 'America/New_York' })
  assert.equal((await entryDoc(timer.id)).startTimeZone, 'America/New_York')
  await tool(memberToken, 'stop_timer', { workspaceId })
  assert.match((await tool(memberToken, 'start_timer', { workspaceId, timeZone: 'Mars/Base' })).error, /IANA/)
})

test('stopping a timer whose day has ended stops it at midnight, as auto-stop does', async () => {
  const startAt = Timestamp.fromDate(new Date(Date.UTC(2026, 10, 2, 15)))
  const entryRef = db.collection(`workspaces/${workspaceId}/timeEntries`).doc()
  await entryRef.set({
    userId: member.uid,
    userDisplayName: 'Mark',
    description: 'Forgot to stop',
    clientId: null,
    clientName: null,
    projectId: null,
    projectName: null,
    taskId: null,
    taskName: null,
    billable: false,
    startAt,
    startTimeZone: 'UTC',
    endAt: null,
    createdAt: startAt,
    updatedAt: startAt,
  })
  await db.doc(`workspaces/${workspaceId}/activeTimers/${member.uid}`).set({ entryId: entryRef.id, startAt })

  const { entry } = await tool(memberToken, 'stop_timer', { workspaceId })
  assert.equal(entry.id, entryRef.id)
  assert.equal(entry.autoStopped, true)
  assert.equal(entry.endAt, '2026-11-03T00:00:00.000Z')
  assert.equal(await activeTimer(member.uid), undefined)
})

test('continues an earlier entry', async () => {
  const { entry } = await tool(memberToken, 'log_time_entry', {
    workspaceId,
    start: '2026-11-18 09:00',
    end: '2026-11-18 10:00',
    taskId: 'design',
    description: 'Mockups',
  })
  const { timer } = await tool(memberToken, 'continue_time_entry', { workspaceId, entryId: entry.id })
  assert.notEqual(timer.id, entry.id)
  assert.deepEqual(
    [timer.description, timer.clientId, timer.projectId, timer.taskId, timer.billable, timer.running],
    ['Mockups', 'maple', 'portal', 'design', true, true],
  )
  await tool(memberToken, 'stop_timer', { workspaceId })
})

test('only the owner and managers add and change clients, projects and tasks', async () => {
  const refused = await tool(memberToken, 'create_client', { workspaceId, name: 'Birch' })
  assert.match(refused.error, /Only the workspace owner and managers/)
  assert.match(
    (await tool(memberToken, 'update_task', { workspaceId, taskId: 'design', archived: true })).error,
    /Only the workspace owner and managers/,
  )

  const { client: managed } = await tool(managerToken, 'create_client', { workspaceId, name: 'Cedar' })
  assert.equal(managed.name, 'Cedar')
  const archivedByManager = await tool(managerToken, 'update_client', {
    workspaceId,
    clientId: managed.id,
    archived: true,
  })
  assert.equal(archivedByManager.client.archived, true)

  const { client } = await tool(ownerToken, 'create_client', { workspaceId, name: '  Birch ' })
  assert.deepEqual([client.name, client.archived], ['Birch', false])
  const { project } = await tool(ownerToken, 'create_project', { workspaceId, name: 'Site', clientId: client.id })
  assert.deepEqual([project.clientId, project.color, project.description], [client.id, '#668a6b', ''])
  const { task } = await tool(ownerToken, 'create_task', {
    workspaceId,
    projectId: project.id,
    name: 'Build',
    billable: true,
    estimateMinutes: 120,
  })
  assert.deepEqual([task.projectId, task.billable, task.estimateMinutes], [project.id, true, 120])

  // New items work for time right away.
  const logged = await tool(memberToken, 'log_time_entry', {
    workspaceId,
    start: '2026-11-19 09:00',
    end: '2026-11-19 10:00',
    taskId: task.id,
  })
  assert.deepEqual([logged.entry.clientName, logged.entry.projectName, logged.entry.billable], ['Birch', 'Site', true])

  const renamed = await tool(ownerToken, 'update_client', { workspaceId, clientId: client.id, name: 'Birch Ltd' })
  assert.deepEqual([renamed.client.name, renamed.client.archived], ['Birch Ltd', false])
  const archivedTask = await tool(ownerToken, 'update_task', { workspaceId, taskId: task.id, archived: true })
  assert.equal(archivedTask.task.archived, true)
  assert.equal(archivedTask.task.name, 'Build', 'fields left out stay as they are')
  const catalog = await tool(memberToken, 'list_catalog', { workspaceId })
  assert.ok(!catalog.tasks.some((item) => item.id === task.id), 'archived tasks are hidden')
  assert.match((await tool(memberToken, 'start_timer', { workspaceId, taskId: task.id })).error, /Build is archived/)

  assert.match(
    (await tool(ownerToken, 'update_project', { workspaceId, projectId: project.id, clientId: 'old' })).error,
    /Old Client is archived/,
  )
  assert.match(
    (await tool(ownerToken, 'create_task', { workspaceId, projectId: 'legacy', name: 'x' })).error,
    /archived/,
  )
  assert.match((await tool(ownerToken, 'create_client', { workspaceId, name: '   ' })).error, /between 1 and 120/)
  assert.match(
    (await tool(ownerToken, 'update_client', { workspaceId, clientId: 'nope', name: 'x' })).error,
    /no client/,
  )
})
