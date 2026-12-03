import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import { app } from '../src/app.js'
import { signAccessToken } from '../src/lib/auth.js'
import { prisma } from '../src/lib/db.js'

vi.mock('../src/lib/db.js', () => ({
  prisma: {
    userMemory: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      delete: vi.fn(),
    },
  },
}))

const mockPrisma = prisma as unknown as {
  userMemory: {
    findMany: ReturnType<typeof vi.fn>
    findFirst: ReturnType<typeof vi.fn>
    delete: ReturnType<typeof vi.fn>
  }
}

describe('Long-Term User Memories API (/api/v1/memories)', () => {
  const userToken = signAccessToken({
    userId: 'user_1',
    companyId: 'company_alpha',
    role: 'EMPLOYEE',
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('GET /api/v1/memories scopes query to authenticated (companyId, userId)', async () => {
    mockPrisma.userMemory.findMany.mockResolvedValueOnce([
      {
        id: 'mem_1',
        category: 'preference',
        content: 'Prefer concise bullet points',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    const res = await request(app)
      .get('/api/v1/memories')
      .set('Authorization', `Bearer ${userToken}`)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
    expect(mockPrisma.userMemory.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'company_alpha', userId: 'user_1' },
      })
    )
  })

  it('DELETE /api/v1/memories/:id returns 404 when memory belongs to another user or company', async () => {
    mockPrisma.userMemory.findFirst.mockResolvedValueOnce(null)

    const res = await request(app)
      .delete('/api/v1/memories/mem_other')
      .set('Authorization', `Bearer ${userToken}`)

    expect(res.status).toBe(404)
    expect(mockPrisma.userMemory.delete).not.toHaveBeenCalled()
  })

  it('DELETE /api/v1/memories/:id deletes owned memory with 200', async () => {
    mockPrisma.userMemory.findFirst.mockResolvedValueOnce({ id: 'mem_1' })
    mockPrisma.userMemory.delete.mockResolvedValueOnce({ id: 'mem_1' })

    const res = await request(app)
      .delete('/api/v1/memories/mem_1')
      .set('Authorization', `Bearer ${userToken}`)

    expect(res.status).toBe(200)
    expect(res.body.success).toBe(true)
    expect(mockPrisma.userMemory.delete).toHaveBeenCalledWith({ where: { id: 'mem_1' } })
  })
})
