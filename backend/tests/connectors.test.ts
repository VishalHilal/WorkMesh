import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import { app } from '../src/app.js'
import { signAccessToken } from '../src/lib/auth.js'
import { prisma } from '../src/lib/db.js'
import { isSafeWebhookUrl } from '../src/routes/connector.routes.js'
import { discoverMcpTools, executeMcpTool } from '../src/services/agent.service.js'

vi.mock('../src/services/agent.service.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/agent.service.js')>()),
  discoverMcpTools: vi.fn(),
  executeMcpTool: vi.fn(),
}))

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
    mcpServer: {
      findMany: vi.fn(),
      create: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    company: {
      findUnique: vi.fn().mockResolvedValue({ slug: 'acme-corp' }),
    },
    mcpActionApproval: {
      findUnique: vi.fn(),
      update: vi.fn(),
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
  mcpServer: {
    findMany: ReturnType<typeof vi.fn>
    create: ReturnType<typeof vi.fn>
    findFirst: ReturnType<typeof vi.fn>
    update: ReturnType<typeof vi.fn>
    delete: ReturnType<typeof vi.fn>
  }
  mcpActionApproval: {
    findUnique: ReturnType<typeof vi.fn>
    update: ReturnType<typeof vi.fn>
  }
  company: {
    findUnique: ReturnType<typeof vi.fn>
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

  it('GET /api/v1/connectors/mcp scopes by company and never exposes authToken', async () => {
    mockPrisma.mcpServer.findMany.mockResolvedValueOnce([{
      id: 'mcp_1',
      companyId: 'company_alpha',
      name: 'Engineering GitHub',
      provider: 'github',
      serverUrl: 'https://8.8.8.8/mcp',
      transport: 'streamable_http',
      authToken: 'secret-token',
      discoveredTools: [{ name: 'search_repositories', description: 'Search repositories' }],
      isActive: true,
      lastDiscoveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }])

    const res = await request(app)
      .get('/api/v1/connectors/mcp')
      .set('Authorization', `Bearer ${adminToken}`)

    expect(res.status).toBe(200)
    expect(mockPrisma.mcpServer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: 'company_alpha' } })
    )
    expect(res.body.data[0].hasAuthToken).toBe(true)
    expect(res.body.data[0]).not.toHaveProperty('authToken')
  })

  it('POST /api/v1/connectors/mcp forbids EMPLOYEE role', async () => {
    const res = await request(app)
      .post('/api/v1/connectors/mcp')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        name: 'Private MCP',
        provider: 'custom',
        serverUrl: 'https://8.8.8.8/mcp',
        transport: 'streamable_http',
      })

    expect(res.status).toBe(403)
    expect(mockPrisma.mcpServer.create).not.toHaveBeenCalled()
  })

  it('POST /api/v1/connectors/mcp rejects private targets and stores public HTTPS servers', async () => {
    const privateRes = await request(app)
      .post('/api/v1/connectors/mcp')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Unsafe', serverUrl: 'https://127.0.0.1/mcp' })

    expect(privateRes.status).toBe(422)
    expect(mockPrisma.mcpServer.create).not.toHaveBeenCalled()

    mockPrisma.mcpServer.create.mockResolvedValueOnce({
      id: 'mcp_2',
      companyId: 'company_alpha',
      name: 'Custom MCP',
      provider: 'custom',
      serverUrl: 'https://8.8.8.8/mcp',
      transport: 'streamable_http',
      authToken: 'secret-token',
      discoveredTools: [],
      isActive: true,
      lastDiscoveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const publicRes = await request(app)
      .post('/api/v1/connectors/mcp')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Custom MCP',
        provider: 'custom',
        serverUrl: 'https://8.8.8.8/mcp',
        authToken: 'secret-token',
      })

    expect(publicRes.status).toBe(201)
    expect(publicRes.body.data.hasAuthToken).toBe(true)
    expect(publicRes.body.data).not.toHaveProperty('authToken')
    expect(mockPrisma.mcpServer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ companyId: 'company_alpha', authToken: 'secret-token' }),
      })
    )
  })


  it('PATCH /api/v1/connectors/mcp/:id updates only a server owned by the authenticated company', async () => {
    const existing = {
      id: 'mcp_4',
      companyId: 'company_alpha',
      name: 'Engineering GitHub',
      provider: 'github',
      serverUrl: 'https://8.8.8.8/mcp',
      transport: 'streamable_http',
      authToken: null,
      discoveredTools: [],
      isActive: true,
      lastDiscoveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    mockPrisma.mcpServer.findFirst.mockResolvedValueOnce(existing)
    mockPrisma.mcpServer.update.mockResolvedValueOnce({ ...existing, isActive: false })

    const res = await request(app)
      .patch('/api/v1/connectors/mcp/mcp_4')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ isActive: false })

    expect(res.status).toBe(200)
    expect(res.body.data.isActive).toBe(false)
    expect(mockPrisma.mcpServer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'mcp_4', companyId: 'company_alpha' } })
    )
  })

  it('DELETE /api/v1/connectors/mcp/:id does not delete another company\'s server', async () => {
    mockPrisma.mcpServer.findFirst.mockResolvedValueOnce(null)

    const res = await request(app)
      .delete('/api/v1/connectors/mcp/mcp_other_company')
      .set('Authorization', `Bearer ${adminToken}`)

    expect(res.status).toBe(404)
    expect(mockPrisma.mcpServer.delete).not.toHaveBeenCalled()
    expect(mockPrisma.mcpServer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'mcp_other_company', companyId: 'company_alpha' } })
    )
  })

  it('POST /api/v1/connectors/mcp/:id/discover proxies tools/list and persists the result', async () => {
    const server = {
      id: 'mcp_3',
      companyId: 'company_alpha',
      name: 'Engineering GitHub',
      provider: 'github',
      serverUrl: 'https://8.8.8.8/mcp',
      transport: 'streamable_http',
      authToken: 'secret-token',
      discoveredTools: [],
      isActive: true,
      lastDiscoveredAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    }
    const tools = [{ name: 'search_repositories', description: 'Search repositories', input_schema: {} }]
    mockPrisma.mcpServer.findFirst.mockResolvedValueOnce(server)
    vi.mocked(discoverMcpTools).mockResolvedValueOnce(tools)
    mockPrisma.mcpServer.update.mockResolvedValueOnce({
      ...server,
      discoveredTools: tools,
      lastDiscoveredAt: new Date(),
    })

    const res = await request(app)
      .post('/api/v1/connectors/mcp/mcp_3/discover')
      .set('Authorization', `Bearer ${adminToken}`)

    expect(res.status).toBe(200)
    expect(res.body.data.tools).toEqual(tools)
    expect(discoverMcpTools).toHaveBeenCalledWith({
      server_url: server.serverUrl,
      transport: server.transport,
      auth_token: server.authToken,
    })
    expect(mockPrisma.mcpServer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'mcp_3', companyId: 'company_alpha' } })
    )
  })

  it('GET /api/v1/connectors/oauth/providers reports configured OAuth providers', async () => {
    const res = await request(app)
      .get('/api/v1/connectors/oauth/providers')
      .set('Authorization', `Bearer ${adminToken}`)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveProperty('github')
    expect(res.body.data).toHaveProperty('notion')
    expect(res.body.data).toHaveProperty('slack')
    expect(res.body.data).toHaveProperty('atlassian')
  })

  it('GET /api/v1/connectors/oauth/github/start returns 403 for EMPLOYEE and 503 when unconfigured', async () => {
    const empRes = await request(app)
      .get('/api/v1/connectors/oauth/github/start')
      .set('Authorization', `Bearer ${employeeToken}`)
    expect(empRes.status).toBe(403)

    const adminRes = await request(app)
      .get('/api/v1/connectors/oauth/github/start')
      .set('Authorization', `Bearer ${adminToken}`)
    expect(adminRes.status).toBe(503)
    expect(adminRes.body.error.code).toBe('OAUTH_NOT_CONFIGURED')
  })

  it('POST /api/v1/connectors/mcp/actions/approve executes tool with edited arguments and enforces single-use', async () => {
    mockPrisma.mcpActionApproval.findUnique.mockResolvedValueOnce({
      id: 'mcp_act_1',
      companyId: 'company_alpha',
      userId: 'user_emp_1',
      serverId: 'mcp_1',
      approvalToken: 'tok-approve-1',
      toolName: 'create_issue',
      arguments: { title: 'Draft title', body: 'Details' },
      status: 'PENDING',
      server: {
        id: 'mcp_1',
        name: 'Engineering GitHub',
        provider: 'github',
        serverUrl: 'https://8.8.8.8/mcp',
        transport: 'streamable_http',
        authToken: 'oauth-token',
        isActive: true,
      },
    })
    vi.mocked(executeMcpTool).mockResolvedValueOnce({
      tool_name: 'create_issue',
      result_text: '{"html_url": "https://github.com/org/repo/issues/42"}',
      summary: 'Created GitHub issue #42.',
    })
    mockPrisma.mcpActionApproval.update.mockResolvedValueOnce({ id: 'mcp_act_1', status: 'APPROVED' })

    const res = await request(app)
      .post('/api/v1/connectors/mcp/actions/approve')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        approval_token: 'tok-approve-1',
        arguments: { title: 'Edited title', body: 'Details' },
      })

    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('APPROVED')
    expect(res.body.data.summary).toBe('Created GitHub issue #42.')
    expect(executeMcpTool).toHaveBeenCalledWith(
      expect.objectContaining({
        tool_name: 'create_issue',
        arguments: { title: 'Edited title', body: 'Details' },
      })
    )

    mockPrisma.mcpActionApproval.findUnique.mockResolvedValueOnce({
      id: 'mcp_act_1',
      companyId: 'company_alpha',
      userId: 'user_emp_1',
      approvalToken: 'tok-approve-1',
      toolName: 'create_issue',
      status: 'APPROVED',
      server: { id: 'mcp_1', isActive: true },
    })

    const dupRes = await request(app)
      .post('/api/v1/connectors/mcp/actions/approve')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ approval_token: 'tok-approve-1' })

    expect(dupRes.status).toBe(409)
  })

  it('POST /api/v1/connectors/mcp/actions/reject marks action rejected without executing', async () => {
    mockPrisma.mcpActionApproval.findUnique.mockResolvedValueOnce({
      id: 'mcp_act_2',
      companyId: 'company_alpha',
      userId: 'user_emp_1',
      serverId: 'mcp_1',
      approvalToken: 'tok-reject-1',
      toolName: 'slack_post_message',
      status: 'PENDING',
    })
    mockPrisma.mcpActionApproval.update.mockResolvedValueOnce({ id: 'mcp_act_2', status: 'REJECTED' })

    const res = await request(app)
      .post('/api/v1/connectors/mcp/actions/reject')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ approval_token: 'tok-reject-1' })

    expect(res.status).toBe(200)
    expect(res.body.data.status).toBe('REJECTED')
    expect(mockPrisma.mcpActionApproval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'mcp_act_2' },
        data: { status: 'REJECTED' },
      })
    )
  })

  it('blocks connector mutations with 403 DEMO_WORKSPACE_READ_ONLY for the shared demo workspace', async () => {
    mockPrisma.company.findUnique.mockResolvedValueOnce({ slug: 'workmesh-tech' })

    const res = await request(app)
      .post('/api/v1/connectors/mcp')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        name: 'Personal GitHub',
        provider: 'github',
        serverUrl: 'https://8.8.8.8/mcp',
        transport: 'streamable_http',
      })

    expect(res.status).toBe(403)
    expect(res.body.error.code).toBe('DEMO_WORKSPACE_READ_ONLY')
    expect(mockPrisma.mcpServer.create).not.toHaveBeenCalled()
  })
})
