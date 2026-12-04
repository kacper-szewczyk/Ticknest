import express, { type Express, type Request, type Response } from 'express'
import { getFirestore } from 'firebase-admin/firestore'
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js'
import { metadataHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/metadata.js'
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js'
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js'
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js'
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import type { OAuthMetadata, OAuthProtectedResourceMetadata } from '@modelcontextprotocol/sdk/shared/auth.js'
import { logger } from 'firebase-functions'
import { callerKey, publicUrl, resolvePublicBaseUrl } from './baseUrl'
import { FirestoreOAuthProvider, type McpAuthExtra } from './oauthProvider'
import { registerTools } from './tools'
import { firestoreAsUser, userFirestoreConfigFromEnv, type UserFirestoreConfig } from './userFirestore'

export type McpServerConfig = {
  projectId: string
  region: string
  /** The Tickness web app, which hosts the consent page. */
  appUrl: string
  isEmulator: boolean
}

/** OAuth 2.0 authorization server metadata (RFC 8414) for an issuer that may have a path, such as `/mcp`. */
export function authorizationServerMetadata(base: URL): OAuthMetadata {
  return {
    issuer: base.href.replace(/\/$/, ''),
    authorization_endpoint: publicUrl(base, '/authorize'),
    token_endpoint: publicUrl(base, '/token'),
    registration_endpoint: publicUrl(base, '/register'),
    revocation_endpoint: publicUrl(base, '/revoke'),
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['client_secret_post', 'none'],
    revocation_endpoint_auth_methods_supported: ['client_secret_post'],
  }
}

/** OAuth 2.0 protected resource metadata (RFC 9728): the MCP server and the authorization server it trusts. */
export function protectedResourceMetadata(base: URL): OAuthProtectedResourceMetadata {
  return {
    resource: base.href.replace(/\/$/, ''),
    authorization_servers: [base.href.replace(/\/$/, '')],
    resource_name: 'Tickness',
    bearer_methods_supported: ['header'],
  }
}

const rateLimit = {
  keyGenerator: (req: Request) => callerKey(req.get('x-forwarded-for'), req.socket?.remoteAddress),
  // The default validations assume a standalone Express app and would reject the key above.
  validate: false,
}

function methodNotAllowed(_req: Request, res: Response): void {
  res
    .status(405)
    .set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null })
}

/**
 * The app behind one public base URL. Paths are relative to the function, so `/authorize` here is
 * `https://<region>-<project>.cloudfunctions.net/mcp/authorize` publicly.
 */
function createApp(base: URL, config: McpServerConfig): Express {
  const provider = new FirestoreOAuthProvider(getFirestore(), base, config.appUrl)
  const metadata = authorizationServerMetadata(base)
  const resourceMetadataPath = '/.well-known/oauth-protected-resource'
  const userFirestore = userFirestoreConfigFromEnv()

  const app = express()

  app.use('/authorize', authorizationHandler({ provider, rateLimit }))
  app.use('/token', tokenHandler({ provider, rateLimit }))
  app.use('/register', clientRegistrationHandler({ clientsStore: provider.clientsStore, rateLimit }))
  app.use('/revoke', revocationHandler({ provider, rateLimit }))
  // Clients look up an issuer with a path both ways: RFC 8414 and OpenID Connect discovery appended to the issuer.
  app.use('/.well-known/oauth-authorization-server', metadataHandler(metadata))
  app.use('/.well-known/openid-configuration', metadataHandler(metadata))
  app.use(resourceMetadataPath, metadataHandler(protectedResourceMetadata(base)))

  app.post(
    '/',
    requireBearerAuth({
      verifier: provider,
      resourceMetadataUrl: publicUrl(base, resourceMetadataPath),
      expectedResource: base,
    }),
    (req, res, next) => {
      handleMcpCall(req, res, userFirestore).catch(next)
    },
  )
  app.all('/', methodNotAllowed)
  return app
}

async function handleMcpCall(req: Request, res: Response, userFirestore: UserFirestoreConfig): Promise<void> {
  const extra = req.auth?.extra as McpAuthExtra | undefined
  if (!extra) throw new Error('The bearer middleware did not attach the connection.')
  const { uid } = extra
  // Stateless: a server and transport per request, so any function instance can answer any call.
  const server = new McpServer({ name: 'tickness', version: '1.0.0' })
  registerTools(server, { uid, firestore: () => firestoreAsUser(uid, userFirestore) })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    void transport.close()
    void server.close()
  })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (error) {
    logger.error('MCP request failed', { error: error instanceof Error ? error.message : String(error) })
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error.' }, id: null })
    }
  }
}

const apps = new Map<string, Express>()

/** Entry point of the `mcp` HTTP function. */
export function handleMcpRequest(req: Request, res: Response, config: McpServerConfig): void {
  const base = resolvePublicBaseUrl({
    host: req.get('host'),
    isEmulator: config.isEmulator,
    projectId: config.projectId,
    region: config.region,
  })
  if (!base) {
    res.status(404).send('Not found')
    return
  }
  let app = apps.get(base.href)
  if (!app) {
    app = createApp(base, config)
    apps.set(base.href, app)
  }
  app(req, res)
}
