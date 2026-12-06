import { Router } from 'express'
import crypto from 'node:crypto'
import { z } from 'zod'
import rateLimit from 'express-rate-limit'
import { prisma } from '../lib/db.js'
import { hashPassword, verifyPassword, signAccessToken } from '../lib/auth.js'
import { authenticate, getAuthenticatedCompanyId } from '../middleware/auth.middleware.js'
import { requireRole } from '../middleware/role.middleware.js'
import { recordAuditEvent } from '../lib/audit.js'
import { DEMO_WORKSPACE_SLUG } from '../lib/demoGuard.js'

const authRouter = Router()

// Rate limiting on login: 5 attempts per 15 minutes (50 in test mode)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env['NODE_ENV'] === 'test' ? 50 : 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  validate: { xForwardedForHeader: false, default: false },
  message: {
    error: {
      code: 'TOO_MANY_REQUESTS',
      message: 'Too many login attempts. Please try again later.',
    },
    meta: { timestamp: new Date().toISOString() },
  },
})

const loginSchema = z.object({
  email: z.string().email('Invalid email address'),
  password: z.string().min(1, 'Password is required'),
})

const registerSchema = z.object({
  companyName: z.string().trim().min(2, 'Company name must be at least 2 characters').max(80),
  firstName: z.string().trim().min(1, 'First name is required').max(50),
  lastName: z.string().trim().min(1, 'Last name is required').max(50),
  email: z.string().trim().email('Invalid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(100),
})

const demoSessionSchema = z.object({
  role: z.enum(['EMPLOYEE', 'MANAGER']),
  deviceId: z.string().trim().min(8).max(128),
})

function buildCompanySlug(companyName: string): string {
  const base = companyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const suffix = crypto.randomBytes(3).toString('hex')
  return `${base || 'workspace'}-${suffix}`
}

authRouter.post('/register', loginLimiter, async (req, res, next) => {
  try {
    const parseResult = registerSchema.safeParse(req.body)
    if (!parseResult.success) {
      res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid registration details.',
          details: parseResult.error.flatten().fieldErrors,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const { companyName, firstName, lastName, email, password } = parseResult.data
    const normalizedEmail = email.toLowerCase()

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true },
    })

    if (existingUser) {
      res.status(409).json({
        error: {
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'An account with this email already exists.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const passwordHash = await hashPassword(password)
    const slug = buildCompanySlug(companyName)

    const { user, company, membership } = await prisma.$transaction(async (tx) => {
      const createdCompany = await tx.company.create({
        data: {
          name: companyName,
          slug,
        },
      })

      const createdUser = await tx.user.create({
        data: {
          email: normalizedEmail,
          passwordHash,
          firstName,
          lastName,
        },
      })

      const createdMembership = await tx.membership.create({
        data: {
          userId: createdUser.id,
          companyId: createdCompany.id,
          role: 'ADMIN',
        },
      })

      return { user: createdUser, company: createdCompany, membership: createdMembership }
    })

    const accessToken = signAccessToken({
      userId: user.id,
      companyId: company.id,
      role: membership.role,
    })

    void recordAuditEvent({
      companyId: company.id,
      userId: user.id,
      action: 'AUTH_REGISTER_SUCCESS',
      entityType: 'User',
      entityId: user.id,
      details: { email: user.email, companyName: company.name, role: membership.role },
      ipAddress: req.ip || req.socket.remoteAddress,
    }).catch(() => {})

    res.status(201).json({
      data: {
        accessToken,
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          companyId: company.id,
          companySlug: company.slug,
          role: membership.role,
        },
      },
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (error) {
    next(error)
  }
})

authRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const parseResult = loginSchema.safeParse(req.body)
    if (!parseResult.success) {
      res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request body.',
          details: parseResult.error.flatten().fieldErrors,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const { email, password } = parseResult.data

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        memberships: {
          include: {
            company: true,
          },
        },
      },
    })

    if (!user || !user.isActive) {
      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const isValidPassword = await verifyPassword(password, user.passwordHash)
    if (!isValidPassword) {
      const primaryMembership = user.memberships.find((m) => m.company?.isActive) ?? user.memberships[0]
      if (primaryMembership) {
        void recordAuditEvent({
          companyId: primaryMembership.companyId,
          userId: user.id,
          action: 'AUTH_LOGIN_FAILED',
          entityType: 'User',
          entityId: user.id,
          details: { email: user.email, reason: 'INVALID_CREDENTIALS' },
          ipAddress: req.ip || req.socket.remoteAddress,
        }).catch(() => {})
      }
      res.status(401).json({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const primaryMembership = user.memberships.find((m) => m.company?.isActive)
    if (!primaryMembership) {
      res.status(401).json({
        error: {
          code: 'NO_ACTIVE_COMPANY',
          message: 'User does not belong to an active company.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const accessToken = signAccessToken({
      userId: user.id,
      companyId: primaryMembership.companyId,
      role: primaryMembership.role,
    })

    void recordAuditEvent({
      companyId: primaryMembership.companyId,
      userId: user.id,
      action: 'AUTH_LOGIN_SUCCESS',
      entityType: 'User',
      entityId: user.id,
      details: { email: user.email, role: primaryMembership.role },
      ipAddress: req.ip || req.socket.remoteAddress,
    }).catch(() => {})

    res.status(200).json({
      data: {
        accessToken,
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          companyId: primaryMembership.companyId,
          companySlug: primaryMembership.company?.slug,
          role: primaryMembership.role,
        },
      },
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (error) {
    next(error)
  }
})

// Isolated per-device demo session for the shared read-only demo workspace
authRouter.post('/demo-session', loginLimiter, async (req, res, next) => {
  try {
    const parseResult = demoSessionSchema.safeParse(req.body)
    if (!parseResult.success) {
      res.status(422).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid demo session request.',
          details: parseResult.error.flatten().fieldErrors,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const { role, deviceId } = parseResult.data
    const company = await prisma.company.findUnique({
      where: { slug: DEMO_WORKSPACE_SLUG },
      select: { id: true, slug: true, isActive: true },
    })

    if (!company || !company.isActive) {
      res.status(404).json({
        error: {
          code: 'DEMO_WORKSPACE_NOT_FOUND',
          message: 'Shared demo workspace is not available.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const deviceHash = crypto.createHash('sha256').update(deviceId).digest('hex').slice(0, 12)
    const demoEmail = `demo-${role.toLowerCase()}-${deviceHash}@workmesh.tech`

    let user = await prisma.user.findUnique({
      where: { email: demoEmail },
    })

    if (!user) {
      const randomPasswordHash = await hashPassword(crypto.randomBytes(24).toString('hex'))
      user = await prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            email: demoEmail,
            passwordHash: randomPasswordHash,
            firstName: 'Demo',
            lastName: role === 'MANAGER' ? 'Manager' : 'Employee',
          },
        })
        await tx.membership.create({
          data: {
            userId: createdUser.id,
            companyId: company.id,
            role,
          },
        })
        return createdUser
      })
    } else {
      await prisma.membership.upsert({
        where: { userId_companyId: { userId: user.id, companyId: company.id } },
        update: { role },
        create: { userId: user.id, companyId: company.id, role },
      })
    }

    const accessToken = signAccessToken({
      userId: user.id,
      companyId: company.id,
      role,
    })

    res.status(200).json({
      data: {
        accessToken,
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          companyId: company.id,
          companySlug: company.slug,
          role,
        },
      },
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (error) {
    next(error)
  }
})

// Current user profile route — requires authentication
authRouter.get('/me', authenticate, (req, res) => {
  res.status(200).json({
    data: { user: req.user },
    meta: { timestamp: new Date().toISOString() },
  })
})

// Admin-only route — requires authentication + ADMIN or SUPER_ADMIN role
authRouter.get('/admin-only', authenticate, requireRole('ADMIN', 'SUPER_ADMIN'), (_req, res) => {
  res.status(200).json({
    data: { message: 'Admin access granted.' },
    meta: { timestamp: new Date().toISOString() },
  })
})

// Company-scoped route — demonstrates strict isolation preventing cross-tenant access
authRouter.get('/company-resource/:targetCompanyId', authenticate, (req, res) => {
  const companyId = getAuthenticatedCompanyId(req)
  const { targetCompanyId } = req.params

  if (companyId !== targetCompanyId) {
    res.status(403).json({
      error: {
        code: 'FORBIDDEN',
        message: 'Cross-company access denied. You do not have access to this company resource.',
      },
      meta: { timestamp: new Date().toISOString() },
    })
    return
  }

  res.status(200).json({
    data: { companyId, message: 'Company resource access granted.' },
    meta: { timestamp: new Date().toISOString() },
  })
})

export { authRouter }
