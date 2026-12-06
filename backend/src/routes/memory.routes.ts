import { Router, type Request, type Response, type NextFunction } from 'express'
import { prisma } from '../lib/db.js'
import { isDemoWorkspace, rejectIfDemoWorkspace } from '../lib/demoGuard.js'
import { authenticate, getAuthenticatedCompanyId } from '../middleware/auth.middleware.js'

const memoryRouter = Router()
memoryRouter.use(authenticate)

/**
 * GET /api/v1/memories
 * List saved long-term memories strictly scoped to caller's (companyId, userId).
 */
memoryRouter.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    if (await isDemoWorkspace(companyId)) {
      res.status(200).json({ success: true, data: [] })
      return
    }
    const userId = req.user!.userId

    const memories = await prisma.userMemory.findMany({
      where: { companyId, userId },
      orderBy: { updatedAt: 'desc' },
      take: 30,
      select: {
        id: true,
        category: true,
        content: true,
        createdAt: true,
        updatedAt: true,
      },
    })

    res.status(200).json({
      success: true,
      data: memories,
    })
  } catch (err) {
    next(err)
  }
})

/**
 * DELETE /api/v1/memories/:id
 * Delete a saved memory belonging to the caller's (companyId, userId).
 */
memoryRouter.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    if (await rejectIfDemoWorkspace(companyId, res, 'Memory management')) return
    const userId = req.user!.userId
    const id = String(req.params.id)

    const existing = await prisma.userMemory.findFirst({
      where: { id, companyId, userId },
      select: { id: true },
    })

    if (!existing) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Saved memory not found.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    await prisma.userMemory.delete({ where: { id } })
    res.status(200).json({ success: true })
  } catch (err) {
    next(err)
  }
})

export { memoryRouter }
