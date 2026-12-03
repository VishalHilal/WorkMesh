import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { prisma } from '../lib/db.js'
import { recordAuditEvent } from '../lib/audit.js'
import { authenticate, getAuthenticatedCompanyId } from '../middleware/auth.middleware.js'
import { requireRole } from '../middleware/role.middleware.js'

const connectorRouter = Router()
connectorRouter.use(authenticate)

/**
 * Block localhost, loopback, link-local, and private RFC1918 targets to prevent SSRF.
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

  const host = parsed.hostname.toLowerCase()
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

  // Block private/link-local IPv4 ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (ipv4Match) {
    const a = Number(ipv4Match[1])
    const b = Number(ipv4Match[2])
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return false
    }
  }

  return true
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

export { connectorRouter }
