import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { ConnectorsPage } from './ConnectorsPage'

const { mockRole } = vi.hoisted(() => ({ mockRole: { value: 'ADMIN' } }))

vi.mock('../../context', () => ({
  useAuth: () => ({
    user: {
      id: 'user_1',
      firstName: 'Alex',
      lastName: 'Chen',
      email: 'alex@workmesh.test',
      role: mockRole.value,
      companyId: 'comp_1',
    },
    accessToken: 'test-token',
    logout: vi.fn(),
  }),
  useToast: () => ({ showToast: vi.fn() }),
}))

describe('ConnectorsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockRole.value = 'ADMIN'
  })

  it('displays email outbox items and switches to webhook plugin tab', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/v1/agents/email/outbox') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: [
              {
                id: 'email_1',
                approvalToken: 'tok_1',
                to: 'team@workmesh.test',
                subject: 'Q2 Policy Update',
                body: 'Please review the updated handbook.',
                cc: [],
                status: 'SENT',
                updatedAt: '2026-04-01T10:00:00.000Z',
              },
            ],
          }),
        })
      }
      if (url === '/api/v1/connectors') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, data: null }),
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: true, data: [] }) })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /Settings/i }))
    fireEvent.click(screen.getByRole('button', { name: /Email Outbox/i }))
    await waitFor(() => {
      expect(screen.getByText('Q2 Policy Update')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Webhook Plugin/i }))
    expect(screen.getByPlaceholderText(/hooks\.slack\.com/i)).toBeInTheDocument()
  })

  it('renders MCP servers and discovers tools from the live discovery endpoint', async () => {
    const server = {
      id: 'mcp_1',
      name: 'Engineering GitHub',
      provider: 'github',
      serverUrl: 'https://api.githubcopilot.com/mcp/',
      transport: 'streamable_http',
      hasAuthToken: true,
      discoveredTools: [],
      isActive: true,
      lastDiscoveredAt: null,
      updatedAt: '2026-12-05T10:00:00.000Z',
    }
    let discoveryComplete = false
    const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/v1/connectors/mcp' && (!options?.method || options.method === 'GET')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: [discoveryComplete ? {
              ...server,
              discoveredTools: [{ name: 'search_repositories', description: 'Search GitHub repositories' }],
              lastDiscoveredAt: '2026-12-05T10:01:00.000Z',
            } : server],
          }),
        })
      }
      if (url === '/api/v1/connectors/mcp/mcp_1/discover') {
        discoveryComplete = true
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: { server, tools: [{ name: 'search_repositories', description: 'Search GitHub repositories' }] },
          }),
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: true, data: null }) })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    expect(await screen.findByText('Engineering GitHub')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Discover Tools/i }))
    expect(await screen.findByText('search_repositories')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/connectors/mcp/mcp_1/discover',
      expect.objectContaining({ method: 'POST' })
    )
  })


  it('creates a custom MCP server and updates the enabled state from the list', async () => {
    let savedServer: Record<string, unknown> | null = null
    const fetchMock = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
      if (url === '/api/v1/connectors/mcp' && (!options?.method || options.method === 'GET')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, data: savedServer ? [savedServer] : [] }),
        })
      }
      if (url === '/api/v1/connectors/mcp' && options?.method === 'POST') {
        const payload = JSON.parse(String(options.body))
        savedServer = {
          id: 'mcp_created',
          ...payload,
          hasAuthToken: Boolean(payload.authToken),
          discoveredTools: [],
          lastDiscoveredAt: null,
          updatedAt: '2026-12-05T10:00:00.000Z',
        }
        return Promise.resolve({ ok: true, status: 201, json: async () => ({ success: true, data: savedServer }) })
      }
      if (url === '/api/v1/connectors/mcp/mcp_created' && options?.method === 'PATCH') {
        savedServer = { ...savedServer, ...JSON.parse(String(options.body)) }
        return Promise.resolve({ ok: true, json: async () => ({ success: true, data: savedServer }) })
      }
      if (url === '/api/v1/connectors/mcp/mcp_created' && options?.method === 'DELETE') {
        savedServer = null
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: true, data: null }) })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /Add MCP Server/i }))
    fireEvent.change(screen.getByPlaceholderText('Engineering GitHub'), { target: { value: 'Custom Docs' } })
    fireEvent.change(screen.getByPlaceholderText('https://example.com/mcp'), { target: { value: 'https://8.8.8.8/mcp' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add server' }))

    expect(await screen.findByText('Custom Docs')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/connectors/mcp',
      expect.objectContaining({ method: 'POST' })
    )

    fireEvent.click(screen.getByRole('button', { name: 'Disable' }))
    expect(await screen.findByText('Disabled')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/connectors/mcp/mcp_created',
      expect.objectContaining({ method: 'PATCH' })
    )

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByPlaceholderText('Engineering GitHub'), { target: { value: 'Renamed MCP' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Renamed MCP')).toBeInTheDocument()

    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Renamed MCP' }))
    await waitFor(() => expect(screen.queryByText('Renamed MCP')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/connectors/mcp/mcp_created',
      expect.objectContaining({ method: 'DELETE' })
    )
  })

  it('keeps MCP configuration read-only for employees', async () => {
    mockRole.value = 'EMPLOYEE'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [] }),
    }))

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    expect(await screen.findByText(/Read-only access/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Add MCP Server/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /GitHub Repositories/i })).toBeDisabled()
  })

  it('starts 1-click OAuth flow when clicking a configured OAuth provider card', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/v1/connectors/oauth/providers') {
        return Promise.resolve({
          ok: true,
          json: async () => ({ success: true, data: { github: true } }),
        })
      }
      if (url === '/api/v1/connectors/oauth/github/start') {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: { authUrl: 'https://github.com/login/oauth/authorize?client_id=test' },
          }),
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: true, data: [] }) })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    const githubCard = await screen.findByRole('button', { name: /GitHub/i })
    await waitFor(() => {
      expect(githubCard).toHaveTextContent(/Connect/i)
    })

    fireEvent.click(githubCard)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/connectors/oauth/github/start',
        expect.objectContaining({ headers: expect.any(Object) })
      )
    })
  })
})
