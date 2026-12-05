import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { ConnectorsPage } from './ConnectorsPage'

const { mockRole, mockEmail } = vi.hoisted(() => ({
  mockRole: { value: 'ADMIN' },
  mockEmail: { value: 'alex@acme.com' },
}))

vi.mock('../../context', () => ({
  useAuth: () => ({
    user: {
      id: 'user_1',
      firstName: 'Alex',
      lastName: 'Chen',
      email: mockEmail.value,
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
    mockEmail.value = 'alex@acme.com'
  })

  it('filters available connectors using the search input', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [] }),
    }))

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    expect(await screen.findByText('GitHub')).toBeInTheDocument()
    expect(screen.getByText('Slack')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText(/Search connectors/i), {
      target: { value: 'Slack' },
    })

    expect(screen.getByText('Slack')).toBeInTheDocument()
    expect(screen.queryByText('GitHub')).not.toBeInTheDocument()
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
    fireEvent.click(screen.getByRole('button', { name: /Engineering GitHub/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Discover Tools/i }))
    expect(await screen.findByText('Search Repositories')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/connectors/mcp/mcp_1/discover',
      expect.objectContaining({ method: 'POST' })
    )

    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/connectors/mcp/mcp_1',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ toolPermissions: { search_repositories: 'deny' } }),
        })
      )
    })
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

    fireEvent.click(screen.getByRole('button', { name: /Custom Docs/i }))
    fireEvent.click(await screen.findByRole('button', { name: 'Disable' }))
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
    expect(screen.getByRole('button', { name: 'Connect GitHub' })).toBeDisabled()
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

    const githubConnectBtn = await screen.findByRole('button', { name: 'Connect GitHub' })
    await waitFor(() => {
      expect(githubConnectBtn).toHaveTextContent(/Connect/i)
    })

    fireEvent.click(githubConnectBtn)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v1/connectors/oauth/github/start',
        expect.objectContaining({ headers: expect.any(Object) })
      )
    })
  })

  it('shows read-only banner and disables connector actions for demo workspace users', async () => {
    mockRole.value = 'MANAGER'
    mockEmail.value = 'manager.eng@workmesh.test'

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: [] }),
    }))

    render(
      <MemoryRouter>
        <ConnectorsPage />
      </MemoryRouter>
    )

    expect(await screen.findByTestId('demo-connectors-banner')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Create Your Own Workspace/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add MCP Server' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Connect GitHub' })).toBeDisabled()
  })
})
