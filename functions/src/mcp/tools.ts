import { collectionGroup, doc, getDoc, getDocs, query, where, type Firestore } from 'firebase/firestore/lite'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { registerReadTools } from './readTools'

/** Everything a tool needs to act as the connected user. */
export type ToolContext = {
  uid: string
  /** A Firestore client signed in as the user, so firestore.rules apply to every read and write. */
  firestore: () => Promise<Firestore>
}

export type WorkspaceSummary = {
  id: string
  name: string
  role: 'owner' | 'manager' | 'member'
  weekStartsOn: number
  timezone?: string
}

/** The workspaces the user is an active member of, read the same way the web app's `loadWorkspaces` reads them. */
export async function listWorkspaces(firestore: Firestore, uid: string): Promise<WorkspaceSummary[]> {
  const memberships = await getDocs(query(collectionGroup(firestore, 'members'), where('uid', '==', uid)))
  const workspaces = await Promise.all(
    memberships.docs
      .filter((membership) => membership.data().status !== 'removed')
      .map(async (membership): Promise<WorkspaceSummary | null> => {
        const workspaceId = membership.ref.parent.parent?.id
        if (!workspaceId) return null
        const workspace = await getDoc(doc(firestore, 'workspaces', workspaceId))
        if (!workspace.exists()) return null
        const member = membership.data()
        return {
          id: workspace.id,
          name: String(workspace.data().name ?? ''),
          role: member.role,
          weekStartsOn: Number(workspace.data().weekStartsOn ?? 1),
          ...(typeof member.timezone === 'string' ? { timezone: member.timezone } : {}),
        }
      }),
  )
  return workspaces
    .filter((workspace): workspace is WorkspaceSummary => workspace !== null)
    .sort((a, b) => a.name.localeCompare(b.name))
}

function jsonResult(structuredContent: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent }
}

export function registerTools(server: McpServer, context: ToolContext): void {
  server.registerTool(
    'list_workspaces',
    {
      title: 'List workspaces',
      description:
        'Lists the Tickness workspaces you belong to, with your role in each (owner, manager or member). ' +
        'Other tools take a workspace ID from this list.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => jsonResult({ workspaces: await listWorkspaces(await context.firestore(), context.uid) }),
  )
  registerReadTools(server, context)
}
