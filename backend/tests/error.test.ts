import { describe, it, expect, vi } from 'vitest'
import type { Request, Response, NextFunction } from 'express'
import { errorMiddleware } from '../src/middleware/error.middleware.js'

function createMockRes() {
  const res: Partial<Response> = {}
  res.status = vi.fn().mockReturnValue(res)
  res.json = vi.fn().mockReturnValue(res)
  return res as Response & {
    status: ReturnType<typeof vi.fn>
    json: ReturnType<typeof vi.fn>
  }
}

describe('errorMiddleware', () => {
  const req = {} as Request
  const next = vi.fn() as NextFunction

  it('sanitizes Prisma P1001 / database connectivity errors into 503 SERVICE_UNAVAILABLE without leaking internals', () => {
    const prismaError = Object.assign(
      new Error(
        "Invalid `prisma.user.findUnique()` invocation in C:\\Users\\vishal\\Desktop\\react\\WorkMesh\\backend\\src\\routes\\auth.routes.ts:169:36\nCan't reach database server at ep-calm-bar-bdmlbsyr-pooler.c-8.us-east-2.aws.neon.tech"
      ),
      { code: 'P1001' }
    )
    const res = createMockRes()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    errorMiddleware(prismaError, req, res, next)

    expect(res.status).toHaveBeenCalledWith(503)
    const payload = res.json.mock.calls[0][0]
    expect(payload.error.code).toBe('SERVICE_UNAVAILABLE')
    expect(payload.error.message).toBe('Service is temporarily unavailable. Please try again in a moment.')
    expect(JSON.stringify(payload)).not.toContain('prisma')
    expect(JSON.stringify(payload)).not.toContain('neon.tech')
    expect(JSON.stringify(payload)).not.toContain('C:\\Users')

    consoleSpy.mockRestore()
  })

  it('sanitizes unexpected internal errors containing file paths or stack traces into 500 INTERNAL_ERROR', () => {
    const err = new Error('Unhandled failure at C:\\Users\\vishal\\project\\backend\\src\\index.ts:42')
    const res = createMockRes()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    errorMiddleware(err, req, res, next)

    expect(res.status).toHaveBeenCalledWith(500)
    const payload = res.json.mock.calls[0][0]
    expect(payload.error.code).toBe('INTERNAL_ERROR')
    expect(payload.error.message).toBe('An unexpected server error occurred. Please try again.')
    expect(JSON.stringify(payload)).not.toContain('C:\\Users')

    consoleSpy.mockRestore()
  })
})
