// MCP tools that create and change clients, projects and tasks. They write as the connected user, the way the
// app's catalog editor does (`saveCatalogRecord` in src/lib/catalog.ts), so firestore.rules limit them to the
// workspace owner and managers as they limit the app. Deleting is left out: archive instead.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  collection,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  type DocumentData,
  type Firestore,
} from 'firebase/firestore/lite'
import { z } from 'zod'
import { run } from './results'
import type { ToolContext } from './tools'
import { loadAccess, ToolInputError, type WorkspaceAccess } from './workspaceData'

/** The app's DEFAULT_PROJECT_COLOR (src/lib/projectColors.ts). */
const DEFAULT_PROJECT_COLOR = '#668a6b'
const MAX_NAME_LENGTH = 120
const MAX_PROJECT_DESCRIPTION_LENGTH = 1000
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

type Group = 'clients' | 'projects' | 'tasks'
const KIND: Record<Group, string> = { clients: 'client', projects: 'project', tasks: 'task' }

const workspaceId = z.string().describe('A workspace ID from list_workspaces.')
const name = z.string().describe(`The name, 1 to ${MAX_NAME_LENGTH} characters.`)
const estimateMinutes = z
  .number()
  .int()
  .min(0)
  .nullable()
  .optional()
  .describe('Estimated time in minutes, or null for none.')
const archived = z
  .boolean()
  .optional()
  .describe('true to archive, so it can no longer be picked for new time; false to restore it.')
const projectFields = {
  description: z.string().max(MAX_PROJECT_DESCRIPTION_LENGTH).optional().describe('Notes about the project.'),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .describe('Color as #rrggbb, shown next to the project in the app.'),
  estimateMinutes,
}

const createAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
const updateAnnotations = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false }

function catalogManagersOnly(access: WorkspaceAccess): void {
  if (access.role !== 'owner' && access.role !== 'manager') {
    throw new ToolInputError('Only the workspace owner and managers can add or change clients, projects and tasks.')
  }
}

function cleanName(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_NAME_LENGTH) {
    throw new ToolInputError(`Names must be between 1 and ${MAX_NAME_LENGTH} characters.`)
  }
  return trimmed
}

function itemRef(firestore: Firestore, workspace: string, group: Group, id: string) {
  if (!ID_PATTERN.test(id)) throw new ToolInputError(`There is no ${KIND[group]} with ID ${id}. Call list_catalog.`)
  return doc(firestore, 'workspaces', workspace, group, id)
}

async function readItem(firestore: Firestore, workspace: string, group: Group, id: string): Promise<DocumentData> {
  const data = (await getDoc(itemRef(firestore, workspace, group, id))).data()
  if (!data) throw new ToolInputError(`There is no ${KIND[group]} with ID ${id}. Call list_catalog.`)
  return data
}

/** A parent the item is being attached to must exist and be active, as the app only offers active ones. */
async function requireActiveParent(firestore: Firestore, workspace: string, group: Group, id: string) {
  const parent = await readItem(firestore, workspace, group, id)
  if (parent.archived !== false) {
    throw new ToolInputError(`${String(parent.name)} is archived. Restore it first or choose another ${KIND[group]}.`)
  }
}

function itemOutput(id: string, group: Group, data: DocumentData) {
  const minutes = typeof data.estimateMinutes === 'number' ? data.estimateMinutes : null
  if (group === 'clients') return { id, name: data.name, archived: data.archived === true }
  if (group === 'projects') {
    return {
      id,
      name: data.name,
      clientId: typeof data.clientId === 'string' && data.clientId ? data.clientId : null,
      description: typeof data.description === 'string' ? data.description : '',
      color: data.color,
      estimateMinutes: minutes,
      archived: data.archived === true,
    }
  }
  return {
    id,
    name: data.name,
    projectId: data.projectId,
    billable: data.billable === true,
    estimateMinutes: minutes,
    archived: data.archived === true,
  }
}

export function registerCatalogTools(server: McpServer, context: ToolContext): void {
  const open = async (id: string) => {
    const firestore = await context.firestore()
    const access = await loadAccess(firestore, context.uid, id)
    catalogManagersOnly(access)
    return { firestore, workspace: access.workspaceId }
  }

  async function create(firestore: Firestore, workspace: string, group: Group, fields: DocumentData) {
    const ref = doc(collection(firestore, 'workspaces', workspace, group))
    await setDoc(ref, { ...fields, archived: false, createdAt: serverTimestamp(), updatedAt: serverTimestamp() })
    return {
      workspaceId: workspace,
      [KIND[group]]: itemOutput(ref.id, group, await readItem(firestore, workspace, group, ref.id)),
    }
  }

  async function update(firestore: Firestore, workspace: string, group: Group, id: string, fields: DocumentData) {
    await readItem(firestore, workspace, group, id)
    const changes = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
    await updateDoc(itemRef(firestore, workspace, group, id), { ...changes, updatedAt: serverTimestamp() })
    return {
      workspaceId: workspace,
      [KIND[group]]: itemOutput(id, group, await readItem(firestore, workspace, group, id)),
    }
  }

  server.registerTool(
    'create_client',
    {
      title: 'Add a client',
      description: 'Adds a client to a workspace. Only the workspace owner and managers can.',
      inputSchema: { workspaceId, name },
      annotations: createAnnotations,
    },
    async (input) =>
      run(async () => {
        const { firestore, workspace } = await open(input.workspaceId)
        return create(firestore, workspace, 'clients', { name: cleanName(input.name) })
      }),
  )

  server.registerTool(
    'update_client',
    {
      title: 'Change a client',
      description:
        'Renames, archives or restores a client. Pass only the fields to change. Only the owner and managers can.',
      inputSchema: {
        workspaceId,
        clientId: z.string().describe('A client ID from list_catalog.'),
        name: name.optional(),
        archived,
      },
      annotations: updateAnnotations,
    },
    async (input) =>
      run(async () => {
        const { firestore, workspace } = await open(input.workspaceId)
        return update(firestore, workspace, 'clients', input.clientId, {
          name: input.name === undefined ? undefined : cleanName(input.name),
          archived: input.archived,
        })
      }),
  )

  server.registerTool(
    'create_project',
    {
      title: 'Add a project',
      description: 'Adds a project to a workspace, optionally for a client. Only the workspace owner and managers can.',
      inputSchema: {
        workspaceId,
        name,
        clientId: z.string().nullable().optional().describe('The client it is for, an ID from list_catalog.'),
        ...projectFields,
      },
      annotations: createAnnotations,
    },
    async (input) =>
      run(async () => {
        const { firestore, workspace } = await open(input.workspaceId)
        if (input.clientId) await requireActiveParent(firestore, workspace, 'clients', input.clientId)
        return create(firestore, workspace, 'projects', {
          name: cleanName(input.name),
          clientId: input.clientId || null,
          description: (input.description ?? '').trim(),
          color: input.color ?? DEFAULT_PROJECT_COLOR,
          estimateMinutes: input.estimateMinutes ?? null,
        })
      }),
  )

  server.registerTool(
    'update_project',
    {
      title: 'Change a project',
      description:
        'Changes a project’s name, client, description, color or estimate, or archives or restores it. Pass only ' +
        'the fields to change. Existing time entries keep the names they were logged with. Only the owner and managers can.',
      inputSchema: {
        workspaceId,
        projectId: z.string().describe('A project ID from list_catalog.'),
        name: name.optional(),
        clientId: z.string().nullable().optional().describe('The client it is for, or null for none.'),
        ...projectFields,
        archived,
      },
      annotations: updateAnnotations,
    },
    async (input) =>
      run(async () => {
        const { firestore, workspace } = await open(input.workspaceId)
        const current = await readItem(firestore, workspace, 'projects', input.projectId)
        if (input.clientId && input.clientId !== current.clientId) {
          await requireActiveParent(firestore, workspace, 'clients', input.clientId)
        }
        return update(firestore, workspace, 'projects', input.projectId, {
          name: input.name === undefined ? undefined : cleanName(input.name),
          clientId: input.clientId === undefined ? undefined : input.clientId || null,
          description: input.description?.trim(),
          color: input.color,
          estimateMinutes: input.estimateMinutes,
          archived: input.archived,
        })
      }),
  )

  server.registerTool(
    'create_task',
    {
      title: 'Add a task',
      description:
        'Adds a task to a project. Time logged against it is billable by default when billable is true. Only the ' +
        'workspace owner and managers can.',
      inputSchema: {
        workspaceId,
        projectId: z.string().describe('The project it belongs to, an ID from list_catalog.'),
        name,
        billable: z
          .boolean()
          .optional()
          .describe('Whether time on this task is billable by default. Defaults to false.'),
        estimateMinutes,
      },
      annotations: createAnnotations,
    },
    async (input) =>
      run(async () => {
        const { firestore, workspace } = await open(input.workspaceId)
        await requireActiveParent(firestore, workspace, 'projects', input.projectId)
        return create(firestore, workspace, 'tasks', {
          name: cleanName(input.name),
          projectId: input.projectId,
          estimateMinutes: input.estimateMinutes ?? null,
          billable: input.billable ?? false,
        })
      }),
  )

  server.registerTool(
    'update_task',
    {
      title: 'Change a task',
      description:
        'Changes a task’s name, project, billable default or estimate, or archives or restores it. Pass only the ' +
        'fields to change. Existing time entries keep the names they were logged with. Only the owner and managers can.',
      inputSchema: {
        workspaceId,
        taskId: z.string().describe('A task ID from list_catalog.'),
        name: name.optional(),
        projectId: z.string().optional().describe('Move the task to this project.'),
        billable: z.boolean().optional().describe('Whether time on this task is billable by default.'),
        estimateMinutes,
        archived,
      },
      annotations: updateAnnotations,
    },
    async (input) =>
      run(async () => {
        const { firestore, workspace } = await open(input.workspaceId)
        const current = await readItem(firestore, workspace, 'tasks', input.taskId)
        if (input.projectId && input.projectId !== current.projectId) {
          await requireActiveParent(firestore, workspace, 'projects', input.projectId)
        }
        return update(firestore, workspace, 'tasks', input.taskId, {
          name: input.name === undefined ? undefined : cleanName(input.name),
          projectId: input.projectId,
          billable: input.billable,
          estimateMinutes: input.estimateMinutes,
          archived: input.archived,
        })
      }),
  )
}
