import { describe, it, expect } from 'vitest'
import { toUserFriendlyError } from './errors'

describe('toUserFriendlyError', () => {
  it('masks raw Prisma, file path, and Neon database errors', () => {
    const raw = new Error(
      "Invalid `prisma.user.findUnique()` invocation in C:\\Users\\vishal\\Desktop\\react\\WorkMesh\\backend\\src\\routes\\auth.routes.ts:169:36\nCan't reach database server at ep-calm-bar-bdmlbsyr-pooler.c-8.us-east-2.aws.neon.tech"
    )
    expect(toUserFriendlyError(raw)).toBe(
      'Service is temporarily unavailable. Please try again in a moment.'
    )
  })

  it('maps network failures to a friendly connectivity message', () => {
    expect(toUserFriendlyError(new TypeError('Failed to fetch'))).toBe(
      'Unable to reach the server. Please check your connection and try again.'
    )
  })

  it('preserves clean user-facing API messages', () => {
    expect(toUserFriendlyError(new Error('Invalid email or password.'))).toBe(
      'Invalid email or password.'
    )
  })
})
