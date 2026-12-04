/** The exported name of the HTTP function, which is also the last path segment of its Functions URL. */
export const MCP_FUNCTION_NAME = 'mcp'

export type BaseUrlContext = {
  /** The request's `Host` header. */
  host: string | undefined
  isEmulator: boolean
  projectId: string
  region: string
}

const HOST_PATTERN = /^[A-Za-z0-9.-]+(:\d{1,5})?$/

/**
 * The public URL of the MCP server, which is also its OAuth issuer and resource identifier. The function answers on
 * two URLs, and a client keeps using whichever it was given:
 * - `https://<region>-<project>.cloudfunctions.net/mcp`, the Functions URL shown in Settings;
 * - `https://mcp-<hash>-<region>.a.run.app`, the Cloud Run URL, whose root is the function itself.
 * In the emulator it is `http://<host>/<project>/<region>/mcp`. Any other host is refused, so a forged `Host` header
 * cannot make the server advertise endpoints somewhere else.
 */
export function resolvePublicBaseUrl({ host, isEmulator, projectId, region }: BaseUrlContext): URL | null {
  if (!host || !HOST_PATTERN.test(host)) return null
  const hostname = host.replace(/:\d+$/, '').toLowerCase()
  if (isEmulator) {
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') return null
    return new URL(`http://${host}/${projectId}/${region}/${MCP_FUNCTION_NAME}`)
  }
  if (host !== hostname) return null
  if (hostname === `${region}-${projectId}.cloudfunctions.net`) {
    return new URL(`https://${hostname}/${MCP_FUNCTION_NAME}`)
  }
  if (hostname.startsWith(`${MCP_FUNCTION_NAME}-`) && hostname.endsWith('.a.run.app')) {
    return new URL(`https://${hostname}/`)
  }
  return null
}

/** Joins a path to the base URL, keeping the base's own path (`/mcp`), which `new URL('/x', base)` would drop. */
export function publicUrl(base: URL, path: string): string {
  return `${base.href.replace(/\/$/, '')}${path}`
}

/**
 * The caller's address for the SDK's per-endpoint rate limits. Google's front end appends the real caller to
 * X-Forwarded-For, so the last entry is used; earlier entries are whatever the client sent. `req.ip` is not reliable
 * here because the request reaches this app through the Functions framework's own app.
 */
export function callerKey(forwardedFor: string | undefined, remoteAddress: string | undefined): string {
  const last = forwardedFor?.split(',').at(-1)?.trim()
  return last || remoteAddress || 'unknown'
}

/** The deployed project's ID. Firebase always sets FIREBASE_CONFIG; GCLOUD_PROJECT is the shorter, usual source. */
export function projectIdFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  if (env.GCLOUD_PROJECT) return env.GCLOUD_PROJECT
  try {
    const config = JSON.parse(env.FIREBASE_CONFIG ?? '{}') as { projectId?: unknown }
    return typeof config.projectId === 'string' ? config.projectId : ''
  } catch {
    return ''
  }
}
