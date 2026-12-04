function normalizeBaseUrl(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '')
  if (!trimmed) return ''
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return `https://${trimmed}`
}

/**
 * Resolves a relative `/api/...` path against `VITE_API_URL` when configured
 * (e.g., in Vercel environment variables), or returns the relative path as-is
 * for local Vite dev proxy and unit tests.
 */
export function apiUrl(path: string, baseOverride?: string): string {
  if (baseOverride === undefined && import.meta.env.MODE === 'test') {
    return path
  }
  const base = normalizeBaseUrl(baseOverride ?? import.meta.env.VITE_API_URL)
  if (!base) return path
  if (/^https?:\/\//i.test(path)) return path
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${base}${normalizedPath}`
}
