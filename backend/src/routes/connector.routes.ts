import { Router, type Request, type Response, type NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { createHash, randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { env } from '../config/env.js'
import { prisma } from '../lib/db.js'
import { recordAuditEvent } from '../lib/audit.js'
import { authenticate, getAuthenticatedCompanyId } from '../middleware/auth.middleware.js'
import { requireRole } from '../middleware/role.middleware.js'
import type { Prisma } from '@prisma/client'
import { discoverMcpTools, executeMcpTool, AgentServiceError } from '../services/agent.service.js'

const connectorRouter = Router()

const DEMO_WORKSPACE_SLUG = 'workmesh-tech'

async function rejectIfDemoWorkspace(companyId: string, res: Response): Promise<boolean> {
  const company = await prisma.company?.findUnique({
    where: { id: companyId },
    select: { slug: true },
  })
  if (company?.slug === DEMO_WORKSPACE_SLUG) {
    res.status(403).json({
      error: {
        code: 'DEMO_WORKSPACE_READ_ONLY',
        message:
          'Connectors are read-only in the shared demo workspace. Create your own workspace to connect external integrations.',
      },
      meta: { timestamp: new Date().toISOString() },
    })
    return true
  }
  return false
}

interface OAuthProviderConfig {
  label: string
  serverUrl: string
  transport: 'streamable_http' | 'sse'
  authorizeUrl: string
  tokenUrl: string
  scope: string
  useBasicAuth?: boolean
  useMcpDcr?: boolean
  extraAuthParams?: Record<string, string>
  extractAccessToken?: (tokenJson: Record<string, unknown>) => string | undefined
  getCreds: () => { clientId?: string | undefined; clientSecret?: string | undefined }
}

interface McpDcrClientInfo {
  clientId: string
  authorizationEndpoint: string
  tokenEndpoint: string
}

const mcpDcrClientCache = new Map<string, McpDcrClientInfo>()

async function resolveMcpDcrClient(serverUrl: string, callbackUrl: string): Promise<McpDcrClientInfo> {
  const origin = new URL(serverUrl).origin
  const cacheKey = `${origin}::${callbackUrl}`
  const cached = mcpDcrClientCache.get(cacheKey)
  if (cached) return cached

  const metaRes = await fetch(`${origin}/.well-known/oauth-authorization-server`, {
    headers: { Accept: 'application/json' },
  })
  if (!metaRes.ok) {
    throw new Error(`Failed to fetch OAuth metadata for ${origin} (HTTP ${metaRes.status}).`)
  }
  const meta = (await metaRes.json()) as {
    authorization_endpoint?: string
    token_endpoint?: string
    registration_endpoint?: string
  }
  if (!meta.authorization_endpoint || !meta.token_endpoint || !meta.registration_endpoint) {
    throw new Error(`OAuth metadata for ${origin} is missing required DCR endpoints.`)
  }

  const regRes = await fetch(meta.registration_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'WorkMesh AI',
      redirect_uris: [callbackUrl],
      grant_types: ['authorization_code'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    }),
  })
  if (!regRes.ok) {
    throw new Error(`Dynamic client registration failed for ${origin} (HTTP ${regRes.status}).`)
  }
  const regJson = (await regRes.json()) as { client_id?: string }
  if (!regJson.client_id) {
    throw new Error(`Dynamic client registration for ${origin} did not return a client_id.`)
  }

  const info: McpDcrClientInfo = {
    clientId: regJson.client_id,
    authorizationEndpoint: meta.authorization_endpoint,
    tokenEndpoint: meta.token_endpoint,
  }
  mcpDcrClientCache.set(cacheKey, info)
  return info
}

const OAUTH_PROVIDERS: Record<string, OAuthProviderConfig> = {
  github: {
    label: 'GitHub',
    serverUrl: 'https://api.githubcopilot.com/mcp/',
    transport: 'streamable_http',
    authorizeUrl: 'https://github.com/login/oauth/authorize',
    tokenUrl: 'https://github.com/login/oauth/access_token',
    scope: 'repo read:org read:user',
    getCreds: () => ({ clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET }),
  },
  notion: {
    label: 'Notion',
    serverUrl: 'https://mcp.notion.com/mcp',
    transport: 'streamable_http',
    authorizeUrl: 'https://mcp.notion.com/authorize',
    tokenUrl: 'https://mcp.notion.com/token',
    scope: '',
    useMcpDcr: true,
    getCreds: () => ({ clientId: env.NOTION_CLIENT_ID, clientSecret: env.NOTION_CLIENT_SECRET }),
  },
  slack: {
    label: 'Slack',
    serverUrl: 'https://mcp.slack.com/mcp',
    transport: 'streamable_http',
    authorizeUrl: 'https://slack.com/oauth/v2/authorize',
    tokenUrl: 'https://slack.com/api/oauth.v2.access',
    scope: '',
    extraAuthParams: { user_scope: 'channels:read chat:write users:read' },
    extractAccessToken: (json) =>
      (json.authed_user as { access_token?: string } | undefined)?.access_token ||
      (json.access_token as string | undefined),
    getCreds: () => ({ clientId: env.SLACK_CLIENT_ID, clientSecret: env.SLACK_CLIENT_SECRET }),
  },
  atlassian: {
    label: 'Atlassian',
    serverUrl: 'https://mcp.atlassian.com/v1/mcp',
    transport: 'streamable_http',
    authorizeUrl: 'https://auth.atlassian.com/authorize',
    tokenUrl: 'https://auth.atlassian.com/oauth/token',
    scope: 'read:jira-work write:jira-work read:confluence-content.all offline_access',
    extraAuthParams: { audience: 'api.atlassian.com', prompt: 'consent' },
    getCreds: () => ({
      clientId: env.ATLASSIAN_CLIENT_ID,
      clientSecret: env.ATLASSIAN_CLIENT_SECRET,
    }),
  },
}

function resolvePublicBackendUrl(req: Request): string {
  const configured = env.PUBLIC_BACKEND_URL?.trim()
  if (configured) {
    return configured.replace(/\/+$/, '')
  }
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || req.protocol
  return `${proto}://${req.get('host')}`
}

function resolveFrontendUrl(): string {
  const configured = env.FRONTEND_URL?.trim()
  if (configured) {
    return configured.replace(/\/+$/, '')
  }
  const firstOrigin = env.CORS_ORIGINS.split(',')[0]?.trim() || 'http://localhost:5173'
  return firstOrigin.replace(/\/+$/, '')
}

/**
 * GET /api/v1/connectors/oauth/:provider/callback
 * Public OAuth 2.0 callback verified via signed JWT state. Exchanges code for token and saves McpServer.
 */
connectorRouter.get(
  '/oauth/:provider/callback',
  async (req: Request, res: Response): Promise<void> => {
    const provider = String(req.params.provider || '').toLowerCase()
    const config = OAUTH_PROVIDERS[provider]
    const fallbackFrontend = resolveFrontendUrl()

    if (!config) {
      res.redirect(`${fallbackFrontend}/connectors?oauth=error&message=${encodeURIComponent('Unsupported OAuth provider.')}`)
      return
    }

    const oauthError = req.query.error as string | undefined
    if (oauthError) {
      res.redirect(`${fallbackFrontend}/connectors?oauth=error&message=${encodeURIComponent(oauthError)}`)
      return
    }

    const code = req.query.code as string | undefined
    const stateToken = req.query.state as string | undefined
    if (!code || !stateToken) {
      res.redirect(`${fallbackFrontend}/connectors?oauth=error&message=${encodeURIComponent('Missing OAuth code or state.')}`)
      return
    }

    let statePayload: {
      companyId: string
      userId: string
      provider: string
      frontendOrigin?: string
      codeVerifier?: string
      dcrClientId?: string
      dcrTokenEndpoint?: string
    }
    try {
      statePayload = jwt.verify(stateToken, env.JWT_ACCESS_SECRET) as typeof statePayload
      if (statePayload.provider !== provider || !statePayload.companyId) {
        throw new Error('OAuth state mismatch')
      }
    } catch {
      res.redirect(`${fallbackFrontend}/connectors?oauth=error&message=${encodeURIComponent('OAuth session expired. Please try again.')}`)
      return
    }

    const redirectBase = statePayload.frontendOrigin || fallbackFrontend
    const isDcrFlow = Boolean(statePayload.dcrClientId && statePayload.dcrTokenEndpoint && statePayload.codeVerifier)
    const rawCreds = config.getCreds()
    const clientId = rawCreds.clientId?.trim()
    const clientSecret = rawCreds.clientSecret?.trim()
    if (!isDcrFlow && (!clientId || !clientSecret)) {
      res.redirect(`${redirectBase}/connectors?oauth=error&message=${encodeURIComponent(`${config.label} OAuth is not configured on the server.`)}`)
      return
    }

    const callbackUrl = `${resolvePublicBackendUrl(req)}/api/v1/connectors/oauth/${provider}/callback`

    try {
      const headers: Record<string, string> = { Accept: 'application/json' }
      let body: string
      let tokenEndpoint = config.tokenUrl

      if (isDcrFlow) {
        tokenEndpoint = statePayload.dcrTokenEndpoint!
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
        body = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: statePayload.dcrClientId!,
          code,
          redirect_uri: callbackUrl,
          code_verifier: statePayload.codeVerifier!,
        }).toString()
      } else if (config.useBasicAuth) {
        const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
        headers['Authorization'] = `Basic ${basic}`
        headers['Content-Type'] = 'application/json'
        body = JSON.stringify({
          grant_type: 'authorization_code',
          code,
          redirect_uri: callbackUrl,
        })
      } else {
        headers['Content-Type'] = 'application/x-www-form-urlencoded'
        body = new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId!,
          client_secret: clientSecret!,
          code,
          redirect_uri: callbackUrl,
        }).toString()
      }

      const tokenRes = await fetch(tokenEndpoint, { method: 'POST', headers, body })
      const tokenJson = (await tokenRes.json()) as Record<string, unknown> & {
        access_token?: string
        error?: string
        error_description?: string
      }
      const accessToken = config.extractAccessToken
        ? config.extractAccessToken(tokenJson)
        : tokenJson.access_token
      if (!tokenRes.ok || !accessToken) {
        const reason = tokenJson.error_description || tokenJson.error || 'Token exchange failed.'
        res.redirect(`${redirectBase}/connectors?oauth=error&message=${encodeURIComponent(reason)}`)
        return
      }

      const existing = await prisma.mcpServer.findFirst({
        where: { companyId: statePayload.companyId, provider },
      })

      const server = existing
        ? await prisma.mcpServer.update({
            where: { id: existing.id },
            data: {
              authToken: accessToken,
              isActive: true,
              serverUrl: config.serverUrl,
              transport: config.transport,
            },
          })
        : await prisma.mcpServer.create({
            data: {
              companyId: statePayload.companyId,
              name: config.label,
              provider,
              serverUrl: config.serverUrl,
              transport: config.transport,
              authToken: accessToken,
              isActive: true,
            },
          })

      // Best-effort tool discovery
      try {
        const tools = await discoverMcpTools({
          server_url: server.serverUrl,
          transport: server.transport,
          auth_token: server.authToken,
        })
        await prisma.mcpServer.update({
          where: { id: server.id },
          data: { discoveredTools: tools as unknown as object[], lastDiscoveredAt: new Date() },
        })
      } catch {
        // Tool discovery can be re-run manually from /connectors
      }

      recordAuditEvent({
        companyId: statePayload.companyId,
        userId: statePayload.userId,
        action: 'MCP_OAUTH_CONNECTED',
        entityType: 'McpServer',
        entityId: server.id,
        details: { provider, name: server.name },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.redirect(`${redirectBase}/connectors?oauth=success&provider=${encodeURIComponent(provider)}`)
    } catch {
      res.redirect(`${redirectBase}/connectors?oauth=error&message=${encodeURIComponent('Unexpected error completing OAuth connection.')}`)
    }
  }
)

connectorRouter.use(authenticate)

/**
 * GET /api/v1/connectors/oauth/providers
 * Return which built-in OAuth providers have client credentials configured.
 */
connectorRouter.get('/oauth/providers', (_req: Request, res: Response) => {
  const status: Record<string, boolean> = {}
  for (const [key, cfg] of Object.entries(OAUTH_PROVIDERS)) {
    const { clientId, clientSecret } = cfg.getCreds()
    status[key] = Boolean(cfg.useMcpDcr || (clientId && clientSecret))
  }
  res.status(200).json({ success: true, data: status })
})

/**
 * GET /api/v1/connectors/oauth/:provider/start
 * Generate an official OAuth 2.0 authorization URL for a built-in connector.
 */
connectorRouter.get(
  '/oauth/:provider/start',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return

      const provider = String(req.params.provider || '').toLowerCase()
    const config = OAUTH_PROVIDERS[provider]
    if (!config) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Unsupported OAuth provider.' },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const userId = req.user!.userId
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined
    const callbackUrl = `${resolvePublicBackendUrl(req)}/api/v1/connectors/oauth/${provider}/callback`

    if (config.useMcpDcr) {
      const dcr = await resolveMcpDcrClient(config.serverUrl, callbackUrl)
      const codeVerifier = randomBytes(32).toString('base64url')
      const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
      const state = jwt.sign(
        {
          companyId,
          userId,
          provider,
          frontendOrigin: originHeader || resolveFrontendUrl(),
          codeVerifier,
          dcrClientId: dcr.clientId,
          dcrTokenEndpoint: dcr.tokenEndpoint,
        },
        env.JWT_ACCESS_SECRET,
        { expiresIn: '10m' }
      )
      const params = new URLSearchParams({
        client_id: dcr.clientId,
        redirect_uri: callbackUrl,
        response_type: 'code',
        state,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
      })
      res.status(200).json({
        success: true,
        data: { authUrl: `${dcr.authorizationEndpoint}?${params.toString()}` },
      })
      return
    }

    const rawCreds = config.getCreds()
    const clientId = rawCreds.clientId?.trim()
    const clientSecret = rawCreds.clientSecret?.trim()
    if (!clientId || !clientSecret) {
      res.status(503).json({
        error: {
          code: 'OAUTH_NOT_CONFIGURED',
          message: `${config.label} OAuth credentials are not configured on the backend yet.`,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const state = jwt.sign(
      { companyId, userId, provider, frontendOrigin: originHeader || resolveFrontendUrl() },
      env.JWT_ACCESS_SECRET,
      { expiresIn: '10m' }
    )

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      state,
      ...(config.scope ? { scope: config.scope } : {}),
      ...(config.extraAuthParams ?? {}),
    })

    res.status(200).json({
      success: true,
      data: { authUrl: `${config.authorizeUrl}?${params.toString()}` },
    })
    } catch (err) {
      next(err)
    }
  }
)

/** Return true only for globally routable IPv4/IPv6 addresses. */
function isPublicIpAddress(address: string): boolean {
  const version = isIP(address)
  if (version === 4) {
    const octets = address.split('.').map(Number)
    const a = octets[0] ?? 0
    const b = octets[1] ?? 0
    const c = octets[2] ?? 0
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 88 && c === 99) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    )
  }
  if (version === 6) {
    const normalized = address.toLowerCase()
    // Public IPv6 global unicast is 2000::/3. Exclude documentation,
    // transition and IPv4-mapped forms even though some fall in that block.
    return (
      /^[23]/.test(normalized) &&
      !normalized.startsWith('2001:db8:') &&
      !normalized.startsWith('2001:10:') &&
      !normalized.startsWith('2002:') &&
      !normalized.startsWith('::ffff:')
    )
  }
  return false
}

/**
 * Block localhost, loopback, link-local, and non-public targets to prevent SSRF.
 */
export function isSafeWebhookUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return false
  }

  if (parsed.protocol !== 'https:') {
    return false
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (
    !host ||
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false
  }

  // URL normalizes alternate IPv4 forms; literal IPs must be globally routable.
  if (isIP(host) && !isPublicIpAddress(host)) return false
  if (parsed.username || parsed.password) return false
  return true
}

/**
 * Resolve hostnames before allowing the AI service to connect. Reject the
 * entire hostname if any A/AAAA record points at a non-public address.
 * Network egress rules should additionally block private ranges to mitigate
 * DNS rebinding between validation and the outbound MCP connection.
 */
export async function isSafeRemoteMcpUrl(rawUrl: string): Promise<boolean> {
  if (!isSafeWebhookUrl(rawUrl)) return false
  const parsed = new URL(rawUrl)
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (isIP(host)) return isPublicIpAddress(host)

  try {
    const addresses = await lookup(host, { all: true, verbatim: true })
    return addresses.length > 0 && addresses.every(({ address }) => isPublicIpAddress(address))
  } catch {
    return false
  }
}

const webhookSchema = z.object({
  webhookUrl: z
    .string()
    .trim()
    .url('Please enter a valid URL.')
    .refine(isSafeWebhookUrl, 'Webhook URL must be a public https:// endpoint.'),
  label: z.string().trim().min(1).max(60).optional().default('Team Webhook'),
  isActive: z.boolean().optional().default(true),
})

/**
 * GET /api/v1/connectors
 * Fetch tenant-scoped webhook connector configuration.
 */
connectorRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const connector = await prisma.workspaceConnector.findUnique({
      where: { companyId },
      select: {
        id: true,
        label: true,
        webhookUrl: true,
        isActive: true,
        updatedAt: true,
      },
    })

    res.status(200).json({
      success: true,
      data: connector,
    })
  } catch (err) {
    next(err)
  }
})

/**
 * PUT /api/v1/connectors/webhook
 * Create or update the tenant's Slack/Discord/HTTP webhook connector.
 */
connectorRouter.put(
  '/webhook',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return
      const userId = req.user!.userId

      const parsed = webhookSchema.safeParse(req.body)
      if (!parsed.success) {
        res.status(422).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid webhook configuration.',
            details: parsed.error.flatten().fieldErrors,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const connector = await prisma.workspaceConnector.upsert({
        where: { companyId },
        update: {
          webhookUrl: parsed.data.webhookUrl,
          label: parsed.data.label,
          isActive: parsed.data.isActive,
        },
        create: {
          companyId,
          webhookUrl: parsed.data.webhookUrl,
          label: parsed.data.label,
          isActive: parsed.data.isActive,
        },
        select: {
          id: true,
          label: true,
          webhookUrl: true,
          isActive: true,
          updatedAt: true,
        },
      })

      recordAuditEvent({
        companyId,
        userId,
        action: 'CONNECTOR_WEBHOOK_UPDATED',
        entityType: 'WorkspaceConnector',
        entityId: connector.id,
        details: { label: connector.label, isActive: connector.isActive },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.status(200).json({
        success: true,
        data: connector,
      })
    } catch (err) {
      next(err)
    }
  }
)

/**
 * DELETE /api/v1/connectors/webhook
 * Remove the tenant's webhook connector.
 */
connectorRouter.delete(
  '/webhook',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return
      await prisma.workspaceConnector.deleteMany({ where: { companyId } })
      res.status(200).json({ success: true })
    } catch (err) {
      next(err)
    }
  }
)

const createMcpServerSchema = z.object({
  name: z.string().trim().min(1, 'Server name is required').max(80),
  provider: z.string().trim().min(1).max(40).optional().default('custom'),
  serverUrl: z
    .string()
    .trim()
    .url('Please enter a valid URL.')
    .refine(isSafeWebhookUrl, 'MCP Server URL must be a public https:// endpoint.'),
  transport: z.enum(['streamable_http', 'sse']).optional().default('streamable_http'),
  authToken: z.string().trim().max(2048).optional().nullable(),
  isActive: z.boolean().optional().default(true),
})

const updateMcpServerSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  serverUrl: z
    .string()
    .trim()
    .url('Please enter a valid URL.')
    .refine(isSafeWebhookUrl, 'MCP Server URL must be a public https:// endpoint.')
    .optional(),
  transport: z.enum(['streamable_http', 'sse']).optional(),
  authToken: z.string().trim().max(2048).optional().nullable(),
  isActive: z.boolean().optional(),
  toolPermissions: z.record(z.string(), z.enum(['auto', 'ask', 'deny'])).optional(),
})

function serializeMcpServer(server: {
  id: string
  companyId: string
  name: string
  provider: string
  serverUrl: string
  transport: string
  authToken: string | null
  discoveredTools: unknown
  toolPermissions?: unknown
  isActive: boolean
  lastDiscoveredAt: Date | null
  createdAt: Date
  updatedAt: Date
}) {
  const perms =
    server.toolPermissions &&
    typeof server.toolPermissions === 'object' &&
    !Array.isArray(server.toolPermissions)
      ? (server.toolPermissions as Record<string, string>)
      : {}
  return {
    id: server.id,
    name: server.name,
    provider: server.provider,
    serverUrl: server.serverUrl,
    transport: server.transport,
    hasAuthToken: Boolean(server.authToken),
    discoveredTools: Array.isArray(server.discoveredTools) ? server.discoveredTools : [],
    toolPermissions: perms,
    isActive: server.isActive,
    lastDiscoveredAt: server.lastDiscoveredAt,
    createdAt: server.createdAt,
    updatedAt: server.updatedAt,
  }
}

/**
 * GET /api/v1/connectors/mcp
 * List all configured Remote MCP Servers for the authenticated company.
 */
connectorRouter.get('/mcp', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const servers = await prisma.mcpServer.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
    })

    res.status(200).json({
      success: true,
      data: servers.map(serializeMcpServer),
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/v1/connectors/mcp
 * Register a new Remote MCP Server for the authenticated company.
 */
connectorRouter.post(
  '/mcp',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return
      const userId = req.user!.userId

      const parsed = createMcpServerSchema.safeParse(req.body)
      if (!parsed.success) {
        res.status(422).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid MCP server configuration.',
            details: parsed.error.flatten().fieldErrors,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      if (!(await isSafeRemoteMcpUrl(parsed.data.serverUrl))) {
        res.status(422).json({
          error: { code: 'VALIDATION_ERROR', message: 'MCP Server URL must resolve only to public IP addresses.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const created = await prisma.mcpServer.create({
        data: {
          companyId,
          name: parsed.data.name,
          provider: parsed.data.provider,
          serverUrl: parsed.data.serverUrl,
          transport: parsed.data.transport,
          authToken: parsed.data.authToken || null,
          isActive: parsed.data.isActive,
        },
      })

      recordAuditEvent({
        companyId,
        userId,
        action: 'MCP_SERVER_ADDED',
        entityType: 'McpServer',
        entityId: created.id,
        details: { name: created.name, provider: created.provider, transport: created.transport },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.status(201).json({
        success: true,
        data: serializeMcpServer(created),
      })
    } catch (err) {
      next(err)
    }
  }
)

/**
 * POST /api/v1/connectors/mcp/:id/discover
 * Connect to the remote MCP server via AI service and cache its tools/list result.
 */
connectorRouter.post(
  '/mcp/:id/discover',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return
      const userId = req.user!.userId
      const id = req.params.id as string

      const existing = await prisma.mcpServer.findFirst({
        where: { id, companyId },
      })
      if (!existing) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'MCP server not found.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      if (!(await isSafeRemoteMcpUrl(existing.serverUrl))) {
        res.status(422).json({
          error: { code: 'UNSAFE_MCP_URL', message: 'MCP Server URL resolves to a non-public IP address.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const tools = await discoverMcpTools({
        server_url: existing.serverUrl,
        transport: existing.transport,
        auth_token: existing.authToken,
      })

      const updated = await prisma.mcpServer.update({
        where: { id: existing.id },
        data: {
          discoveredTools: tools as unknown as object[],
          lastDiscoveredAt: new Date(),
        },
      })

      recordAuditEvent({
        companyId,
        userId,
        action: 'MCP_TOOLS_DISCOVERED',
        entityType: 'McpServer',
        entityId: existing.id,
        details: { name: existing.name, toolCount: tools.length },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.status(200).json({
        success: true,
        data: {
          server: serializeMcpServer(updated),
          tools,
        },
      })
    } catch (err) {
      if (err instanceof AgentServiceError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }
      next(err)
    }
  }
)

/**
 * PATCH /api/v1/connectors/mcp/:id
 * Update or toggle an existing Remote MCP Server.
 */
connectorRouter.patch(
  '/mcp/:id',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return
      const id = req.params.id as string

      const existing = await prisma.mcpServer.findFirst({
        where: { id, companyId },
      })
      if (!existing) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'MCP server not found.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const parsed = updateMcpServerSchema.safeParse(req.body)
      if (!parsed.success) {
        res.status(422).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid MCP server update.',
            details: parsed.error.flatten().fieldErrors,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      if (
        parsed.data.serverUrl !== undefined &&
        !(await isSafeRemoteMcpUrl(parsed.data.serverUrl))
      ) {
        res.status(422).json({
          error: { code: 'VALIDATION_ERROR', message: 'MCP Server URL must resolve only to public IP addresses.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const updated = await prisma.mcpServer.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.serverUrl !== undefined ? { serverUrl: parsed.data.serverUrl } : {}),
          ...(parsed.data.transport !== undefined ? { transport: parsed.data.transport } : {}),
          ...(parsed.data.authToken !== undefined ? { authToken: parsed.data.authToken || null } : {}),
          ...(parsed.data.isActive !== undefined ? { isActive: parsed.data.isActive } : {}),
          ...(parsed.data.toolPermissions !== undefined
            ? { toolPermissions: parsed.data.toolPermissions as Prisma.InputJsonValue }
            : {}),
        },
      })

      recordAuditEvent({
        companyId,
        userId: req.user!.userId,
        action: 'MCP_SERVER_UPDATED',
        entityType: 'McpServer',
        entityId: updated.id,
        details: { name: updated.name, isActive: updated.isActive },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.status(200).json({
        success: true,
        data: serializeMcpServer(updated),
      })
    } catch (err) {
      next(err)
    }
  }
)

/**
 * DELETE /api/v1/connectors/mcp/:id
 * Remove a Remote MCP Server from the company workspace.
 */
connectorRouter.delete(
  '/mcp/:id',
  requireRole('ADMIN', 'SUPER_ADMIN', 'MANAGER'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      if (await rejectIfDemoWorkspace(companyId, res)) return
      const userId = req.user!.userId
      const id = req.params.id as string

      const existing = await prisma.mcpServer.findFirst({
        where: { id, companyId },
        select: { id: true, name: true },
      })
      if (!existing) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'MCP server not found.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      await prisma.mcpServer.delete({ where: { id: existing.id } })

      recordAuditEvent({
        companyId,
        userId,
        action: 'MCP_SERVER_REMOVED',
        entityType: 'McpServer',
        entityId: existing.id,
        details: { name: existing.name },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.status(200).json({ success: true })
    } catch (err) {
      next(err)
    }
  }
)

const mcpActionDecisionSchema = z.object({
  approval_token: z.string().trim().min(1, 'Approval token is required').max(255),
  arguments: z.record(z.string(), z.unknown()).optional(),
})

/**
 * POST /api/v1/connectors/mcp/actions/approve
 * Approve and execute a pending write/mutating MCP tool call.
 */
connectorRouter.post(
  '/mcp/actions/approve',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      const userId = req.user!.userId
      const parsed = mcpActionDecisionSchema.safeParse(req.body)

      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid approval request.',
            details: parsed.error.flatten().fieldErrors,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const approval = await prisma.mcpActionApproval.findUnique({
        where: { approvalToken: parsed.data.approval_token },
        include: {
          server: {
            select: {
              id: true,
              name: true,
              provider: true,
              serverUrl: true,
              transport: true,
              authToken: true,
              isActive: true,
            },
          },
        },
      })

      if (!approval || approval.companyId !== companyId || approval.userId !== userId) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Pending MCP action not found.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      if (approval.status !== 'PENDING') {
        res.status(409).json({
          error: {
            code: 'ALREADY_PROCESSED',
            message: `This MCP action has already been ${approval.status.toLowerCase()}.`,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      if (!approval.server || !approval.server.isActive) {
        res.status(400).json({
          error: {
            code: 'MCP_SERVER_INACTIVE',
            message: 'The target MCP server is inactive or no longer connected.',
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const finalArguments =
        parsed.data.arguments ?? ((approval.arguments as Record<string, unknown>) || {})

      try {
        const result = await executeMcpTool({
          server_url: approval.server.serverUrl,
          transport: approval.server.transport,
          auth_token: approval.server.authToken,
          server_name: approval.server.name,
          tool_name: approval.toolName,
          arguments: finalArguments,
        })

        await prisma.mcpActionApproval.update({
          where: { id: approval.id },
          data: {
            status: 'APPROVED',
            arguments: finalArguments as Prisma.InputJsonValue,
            resultText: result.result_text,
          },
        })

        recordAuditEvent({
          companyId,
          userId,
          action: 'MCP_ACTION_APPROVED',
          entityType: 'McpActionApproval',
          entityId: approval.id,
          details: {
            serverId: approval.serverId,
            serverName: approval.server.name,
            toolName: approval.toolName,
          },
          ipAddress: req.ip ?? null,
        }).catch(() => {})

        res.status(200).json({
          success: true,
          data: {
            status: 'APPROVED',
            approval_token: approval.approvalToken,
            server_name: approval.server.name,
            tool_name: approval.toolName,
            result_text: result.result_text,
            summary: result.summary,
          },
        })
      } catch (execErr: unknown) {
        const errMessage =
          execErr instanceof Error ? execErr.message : 'Failed to execute remote MCP tool.'
        await prisma.mcpActionApproval
          .update({
            where: { id: approval.id },
            data: { status: 'FAILED', resultText: errMessage },
          })
          .catch(() => {})

        if (execErr instanceof AgentServiceError) {
          res.status(execErr.statusCode).json({
            error: { code: execErr.code, message: execErr.message },
            meta: { timestamp: new Date().toISOString() },
          })
          return
        }
        throw execErr
      }
    } catch (err) {
      next(err)
    }
  }
)

/**
 * POST /api/v1/connectors/mcp/actions/reject
 * Reject a pending write/mutating MCP tool call without executing it.
 */
connectorRouter.post(
  '/mcp/actions/reject',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const companyId = getAuthenticatedCompanyId(req)
      const userId = req.user!.userId
      const parsed = mcpActionDecisionSchema.safeParse(req.body)

      if (!parsed.success) {
        res.status(400).json({
          error: {
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid rejection request.',
            details: parsed.error.flatten().fieldErrors,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      const approval = await prisma.mcpActionApproval.findUnique({
        where: { approvalToken: parsed.data.approval_token },
      })

      if (!approval || approval.companyId !== companyId || approval.userId !== userId) {
        res.status(404).json({
          error: { code: 'NOT_FOUND', message: 'Pending MCP action not found.' },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      if (approval.status !== 'PENDING') {
        res.status(409).json({
          error: {
            code: 'ALREADY_PROCESSED',
            message: `This MCP action has already been ${approval.status.toLowerCase()}.`,
          },
          meta: { timestamp: new Date().toISOString() },
        })
        return
      }

      await prisma.mcpActionApproval.update({
        where: { id: approval.id },
        data: { status: 'REJECTED' },
      })

      recordAuditEvent({
        companyId,
        userId,
        action: 'MCP_ACTION_REJECTED',
        entityType: 'McpActionApproval',
        entityId: approval.id,
        details: {
          serverId: approval.serverId,
          toolName: approval.toolName,
        },
        ipAddress: req.ip ?? null,
      }).catch(() => {})

      res.status(200).json({
        success: true,
        data: {
          status: 'REJECTED',
          approval_token: approval.approvalToken,
          tool_name: approval.toolName,
        },
      })
    } catch (err) {
      next(err)
    }
  }
)

export { connectorRouter }
