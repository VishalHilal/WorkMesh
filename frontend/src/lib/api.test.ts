import { describe, it, expect } from 'vitest'
import { apiUrl } from './api'

describe('apiUrl', () => {
  it('returns the relative path when no base URL is configured', () => {
    expect(apiUrl('/api/v1/auth/login', '')).toBe('/api/v1/auth/login')
  })

  it('prepends https:// when base URL has no protocol and strips trailing slashes', () => {
    expect(
      apiUrl('/api/v1/auth/login', 'workmesh-production-0c9e0dda.up.railway.app/')
    ).toBe('https://workmesh-production-0c9e0dda.up.railway.app/api/v1/auth/login')
  })

  it('uses explicit https:// base URL cleanly', () => {
    expect(
      apiUrl('/api/v1/rag/chat', 'https://workmesh-production-0c9e0dda.up.railway.app')
    ).toBe('https://workmesh-production-0c9e0dda.up.railway.app/api/v1/rag/chat')
  })
})
