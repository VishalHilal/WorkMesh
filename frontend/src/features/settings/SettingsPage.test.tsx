import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { SettingsPage } from './SettingsPage'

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

describe('SettingsPage (Personalization)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    const store = new Map<string, string>()
    const memoryStorage: Storage = {
      get length() {
        return store.size
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key)
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value))
      },
    }
    vi.stubGlobal('localStorage', memoryStorage)
    Object.defineProperty(window, 'localStorage', {
      value: memoryStorage,
      configurable: true,
    })
  })

  it('toggles Enable memory and opens Manage modal to delete saved memories', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, opts?: RequestInit) => {
      if (url === '/api/v1/memories' && (!opts?.method || opts.method === 'GET')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            success: true,
            data: [
              {
                id: 'mem_1',
                category: 'preference',
                content: 'Prefer concise bullet points',
                createdAt: '2026-04-01T10:00:00.000Z',
                updatedAt: '2026-04-01T10:00:00.000Z',
              },
            ],
          }),
        })
      }
      if (url === '/api/v1/memories/mem_1' && opts?.method === 'DELETE') {
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) })
      }
      return Promise.resolve({ ok: true, json: async () => ({ success: true, data: [] }) })
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    )

    const toggle = screen.getByRole('switch', { name: /Enable memory/i })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(window.localStorage.getItem('workmesh_memory_enabled')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: /^Manage$/i }))

    await waitFor(() => {
      expect(screen.getByText('Prefer concise bullet points')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /Delete memory: Prefer concise bullet points/i }))

    await waitFor(() => {
      expect(screen.queryByText('Prefer concise bullet points')).not.toBeInTheDocument()
    })
  })
})
