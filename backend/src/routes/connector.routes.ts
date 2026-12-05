import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { prisma } from '../lib/db.js'
import { recordAuditEvent } from '../lib/audit.js'
import { authenticate, getAuthenticatedCompanyId } from '../middleware/auth.middleware.js'
import { requireRole } from '../middleware/role.middleware.js'
import { discoverMcpTools, AgentServiceError } from '../services/agent.service.js'

const connectorRouter = Router()
connectorRouter.use(authenticate)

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
  isActive: boolean
  lastDiscoveredAt: Date | null
  createdAt: Date
  updatedAt: Date
}) {
  return {
    id: server.id,
    name: server.name,
    provider: server.provider,
    serverUrl: server.serverUrl,
    transport: server.transport,
    hasAuthToken: Boolean(server.authToken),
    discoveredTools: Array.isArray(server.discoveredTools) ? server.discoveredTools : [],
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

export { connectorRouter }
