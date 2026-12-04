import type { Request, Response, NextFunction } from 'express'

interface AppError extends Error {
  status?: number
  statusCode?: number
  code?: string
}

const DB_UNAVAILABLE_CODES = new Set(['P1001', 'P1002', 'P1008', 'P1017', 'ECONNREFUSED', 'ETIMEDOUT'])

function isDatabaseConnectivityError(err: AppError): boolean {
  if (err.code && DB_UNAVAILABLE_CODES.has(err.code)) return true
  const msg = err.message ?? ''
  return (
    msg.includes("Can't reach database server") ||
    msg.includes('DatabaseNotReachable') ||
    msg.includes('Connection terminated unexpectedly')
  )
}

function containsInternalDetails(message: string): boolean {
  return (
    message.includes('prisma.') ||
    message.includes('invocation in') ||
    /[A-Za-z]:\\/.test(message) ||
    /\/src\/[^\s]+:\d+/.test(message)
  )
}

export function errorMiddleware(
  err: AppError,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const isDbDown = isDatabaseConnectivityError(err)
  const statusCode = isDbDown ? 503 : (err.status ?? err.statusCode ?? 500)

  if (statusCode >= 500) {
    console.error(`[${req.requestId ?? 'no-req-id'}] Server error:`, err)
  }

  let message = 'An unexpected server error occurred. Please try again.'
  if (isDbDown) {
    message = 'Service is temporarily unavailable. Please try again in a moment.'
  } else if (statusCode < 500 && err.message && !containsInternalDetails(err.message)) {
    message = err.message
  }

  res.status(statusCode).json({
    error: {
      code: isDbDown
        ? 'SERVICE_UNAVAILABLE'
        : statusCode >= 500
          ? 'INTERNAL_ERROR'
          : 'REQUEST_ERROR',
      message,
    },
    meta: {
      timestamp: new Date().toISOString(),
      ...(req.requestId ? { requestId: req.requestId } : {}),
    },
  })
}
