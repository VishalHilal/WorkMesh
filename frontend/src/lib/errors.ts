/**
 * Convert raw network, Prisma, or server errors into safe user-facing messages.
 */
export function toUserFriendlyError(
  err: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  const trimmed = raw.trim()
  if (!trimmed) return fallback

  const lower = trimmed.toLowerCase()
  if (
    lower.includes('prisma.') ||
    lower.includes("can't reach database server") ||
    lower.includes('databasenotreachable') ||
    lower.includes('invocation in') ||
    /[a-z]:\\/i.test(trimmed)
  ) {
    return 'Service is temporarily unavailable. Please try again in a moment.'
  }

  if (lower === 'failed to fetch' || lower.includes('networkerror') || lower.includes('econnrefused')) {
    return 'Unable to reach the server. Please check your connection and try again.'
  }

  return trimmed
}
