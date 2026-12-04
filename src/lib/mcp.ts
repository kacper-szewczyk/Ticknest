import { callFunction } from './firebase'

/** What the consent page shows about the app asking to connect. */
export type McpAuthorizationRequest = { clientName: string; redirectHost: string }

/** A connected AI app, as listed in Settings. Times are epoch milliseconds. */
export type McpConnection = { id: string; clientName: string; createdAt: number | null; lastUsedAt: number | null }

export function getMcpAuthorizationRequest(requestId: string): Promise<McpAuthorizationRequest> {
  return callFunction<{ requestId: string }, McpAuthorizationRequest>('getMcpAuthorizationRequest', { requestId })
}

/** Approves the request and returns the AI app's address to continue at, carrying a single-use code. */
export async function approveMcpAuthorization(requestId: string): Promise<string> {
  const { redirectUrl } = await callFunction<{ requestId: string }, { redirectUrl: string }>(
    'approveMcpAuthorization',
    { requestId },
  )
  return redirectUrl
}

/** Declines the request and returns the AI app's address to tell it so. */
export async function denyMcpAuthorization(requestId: string): Promise<string> {
  const { redirectUrl } = await callFunction<{ requestId: string }, { redirectUrl: string }>('denyMcpAuthorization', {
    requestId,
  })
  return redirectUrl
}

export async function listMcpConnections(): Promise<McpConnection[]> {
  const { connections } = await callFunction<Record<string, never>, { connections: McpConnection[] }>(
    'listMcpConnections',
    {},
  )
  return connections
}

export async function revokeMcpConnection(connectionId: string): Promise<void> {
  await callFunction<{ connectionId: string }, { revoked: boolean }>('revokeMcpConnection', { connectionId })
}
