// An AI app connecting to the MCP server sends the browser to `https://app/?mcpAuthRequest=…` to ask for approval.
// Kept apart from `mcp.ts` so the app shell can read the URL without loading the consent page's code.
export const MCP_CONSENT_PARAM = 'mcpAuthRequest'

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** The pending connection request in the URL, if the page was opened to approve one. */
export function mcpAuthRequestId(href: string): string | null {
  const value = new URL(href).searchParams.get(MCP_CONSENT_PARAM)
  return value && REQUEST_ID_PATTERN.test(value) ? value : null
}

/** The same URL without the connection request, keeping any other query and the hash. */
export function withoutMcpAuthRequest(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(MCP_CONSENT_PARAM)
  return url.toString()
}
