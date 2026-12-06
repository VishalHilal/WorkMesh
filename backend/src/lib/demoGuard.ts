import type { Response } from 'express'
import { prisma } from './db.js'

export const DEMO_WORKSPACE_SLUG = 'workmesh-tech'

export async function isDemoWorkspace(companyId: string): Promise<boolean> {
  try {
    const company = await prisma.company?.findUnique({
      where: { id: companyId },
      select: { slug: true },
    })
    return company?.slug === DEMO_WORKSPACE_SLUG
  } catch {
    return false
  }
}

export async function rejectIfDemoWorkspace(
  companyId: string,
  res: Response,
  featureName = 'This action'
): Promise<boolean> {
  if (await isDemoWorkspace(companyId)) {
    res.status(403).json({
      error: {
        code: 'DEMO_WORKSPACE_READ_ONLY',
        message: `${featureName} is read-only in the shared demo workspace. Create your own free workspace to test this feature.`,
      },
      meta: { timestamp: new Date().toISOString() },
    })
    return true
  }
  return false
}
