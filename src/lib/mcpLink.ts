// An AI app connecting to the MCP server sends the browser to `https://app/?mcpAuthRequest=…` to ask for approval.
export const MCP_CONSENT_PARAM = 'mcpAuthRequest'

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/

/** Whether a value has the shape of a connection request ID (43 URL-safe characters). */
export function isMcpAuthRequestId(value: string): boolean {
  return REQUEST_ID_PATTERN.test(value)
}

/** The pending connection request in the URL, if the page was opened to approve one. */
export function mcpAuthRequestId(href: string): string | null {
  const value = new URL(href).searchParams.get(MCP_CONSENT_PARAM)
  return value && isMcpAuthRequestId(value) ? value : null
}

/** The same URL without the connection request, keeping any other query and the hash. */
export function withoutMcpAuthRequest(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(MCP_CONSENT_PARAM)
  return url.toString()
}
