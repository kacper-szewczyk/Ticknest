// Server-only collections behind the MCP server's OAuth: firestore.rules deny every client read and write, and only
// the Admin SDK in Functions touches them. Kept apart from the SDK code so the callables stay light to load.
export const MCP_CLIENTS = 'mcpClients'
export const MCP_AUTH_REQUESTS = 'mcpAuthRequests'
export const MCP_AUTH_CODES = 'mcpAuthCodes'
export const MCP_GRANTS = 'mcpGrants'

/** The query parameter that sends the browser to the web app's consent page. */
export const CONSENT_PARAM = 'mcpAuthRequest'
