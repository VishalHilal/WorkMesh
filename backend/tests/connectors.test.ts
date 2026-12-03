import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import { app } from '../src/app.js'
import { signAccessToken } from '../src/lib/auth.js'
import { prisma } from '../src/lib/db.js'
import { isSafeWebhookUrl } from '../src/routes/connector.routes.js'

vi.mock('../src/lib/db.js', () => ({
  prisma: {
    emailDraft: {
      findMany: vi.fn(),
    },
    workspaceConnector: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
    auditLog: {
      create: vi.fn().mockResolvedValue({ id: 'audit_1' }),
    },
  },
}))

const mockPrisma = prisma as unknown as {
  emailDraft: { findMany: ReturnType<typeof vi.fn> }
  workspaceConnector: {
    findUnique: ReturnType<typeof vi.fn>
    upsert: ReturnType<typeof vi.fn>
    deleteMany: ReturnType<typeof vi.fn>
  }
}

describe('Workspace Outbox & Webhook Connector API', () => {
  const adminToken = signAccessToken({
    userId: 'user_admin_1',
    companyId: 'company_alpha',
    role: 'ADMIN',
  })

  const employeeToken = signAccessToken({
    userId: 'user_emp_1',
    companyId: 'company_alpha',
    role: 'EMPLOYEE',
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('validates webhook URLs against SSRF targets', () => {
    expect(isSafeWebhookUrl('https://discord.com/api/webhooks/123/abc')).toBe(true)
    expect(isSafeWebhookUrl('http://discord.com/api/webhooks/123/abc')).toBe(false)
    expect(isSafeWebhookUrl('https://localhost:3000/hook')).toBe(false)
    expect(isSafeWebhookUrl('https://127.0.0.1/hook')).toBe(false)
    expect(isSafeWebhookUrl('https://169.254.169.254/latest/meta-data')).toBe(false)
    expect(isSafeWebhookUrl('https://192.168.1.10/hook')).toBe(false)
  })

  it('GET /api/v1/agents/email/outbox returns APPROVED drafts scoped to companyId', async () => {
    mockPrisma.emailDraft.findMany.mockResolvedValueOnce([
      {
        id: 'draft_1',
        approvalToken: 'tok_1',
        to: 'hr@workmesh.com',
        subject: 'Leave Request',
        body: 'Requesting leave',
        cc: [],
        status: 'APPROVED',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ])

    const res = await request(app)
      .get('/api/v1/agents/email/outbox')
      .set('Authorization', `Bearer ${employeeToken}`)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
    expect(mockPrisma.emailDraft.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { companyId: 'company_alpha', status: 'APPROVED' },
      })
    )
  })

  it('PUT /api/v1/connectors/webhook forbids EMPLOYEE role with 403', async () => {
    const res = await request(app)
      .put('/api/v1/connectors/webhook')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ webhookUrl: 'https://discord.com/api/webhooks/123/abc' })

    expect(res.status).toBe(403)
  })

  it('PUT /api/v1/connectors/webhook rejects private SSRF URLs with 422', async () => {
    const res = await request(app)
      .put('/api/v1/connectors/webhook')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ webhookUrl: 'https://127.0.0.1/internal' })

    expect(res.status).toBe(422)
  })

  it('PUT /api/v1/connectors/webhook saves valid public https webhook for ADMIN', async () => {
    mockPrisma.workspaceConnector.upsert.mockResolvedValueOnce({
      id: 'conn_1',
      label: 'Engineering Discord',
      webhookUrl: 'https://discord.com/api/webhooks/123/abc',
      isActive: true,
      updatedAt: new Date().toISOString(),
    })

    const res = await request(app)
      .put('/api/v1/connectors/webhook')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        webhookUrl: 'https://discord.com/api/webhooks/123/abc',
        label: 'Engineering Discord',
      })

    expect(res.status).toBe(200)
    expect(res.body.data.label).toBe('Engineering Discord')
  })
})
