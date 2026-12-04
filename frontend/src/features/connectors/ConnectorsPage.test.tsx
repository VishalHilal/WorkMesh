import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { ConnectorsPage } from './ConnectorsPage'

vi.mock('../../context', () => ({
  useAuth: () => ({
    user: {
      id: 'user_1',
      firstName: 'Alex',
      lastName: 'Chen',
      email: 'alex@workmesh.test',
      role: 'ADMIN',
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

    await waitFor(() => {
      expect(screen.getByText('Q2 Policy Update')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Webhook Plugin/i }))
    expect(screen.getByPlaceholderText(/hooks\.slack\.com/i)).toBeInTheDocument()
  })
})
