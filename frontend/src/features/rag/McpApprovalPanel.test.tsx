import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { McpApprovalPanel } from './McpApprovalPanel'
import * as api from '../../services/api'
import type { McpApprovalPayload } from './types'

const sampleAction: McpApprovalPayload = {
  approval_token: 'mcp-tok-123',
  server_id: 'srv-1',
  server_name: 'Engineering GitHub',
  provider: 'github',
  tool_name: 'create_issue',
  tool_description: 'Create a new GitHub issue in a repository.',
  arguments: {
    title: 'Fix OAuth callback timeout',
    body: 'Increase timeout for slow IdP responses.',
  },
}

describe('McpApprovalPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders clean labeled inputs and submits edited arguments on Approve & Execute', async () => {
    const spy = vi.spyOn(api, 'approveMcpAction').mockResolvedValue({
      status: 'APPROVED',
      approval_token: 'mcp-tok-123',
      server_name: 'Engineering GitHub',
      tool_name: 'create_issue',
      result_text: '{"number": 99}',
      summary: 'Created issue #99 successfully.',
    })

    render(<McpApprovalPanel action={sampleAction} accessToken="jwt-token" />)

    const titleInput = screen.getByLabelText('Title') as HTMLInputElement
    expect(titleInput.value).toBe('Fix OAuth callback timeout')

    fireEvent.change(titleInput, { target: { value: 'Fix OAuth callback retry' } })
    fireEvent.click(screen.getByRole('button', { name: /approve & execute/i }))

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith(
        'mcp-tok-123',
        {
          title: 'Fix OAuth callback retry',
          body: 'Increase timeout for slow IdP responses.',
        },
        'jwt-token'
      )
    })

    expect(await screen.findByTestId('mcp-approval-approved')).toBeInTheDocument()
    expect(screen.getByText('Created issue #99 successfully.')).toBeInTheDocument()
  })

  it('calls rejectMcpAction and shows rejected state on Reject', async () => {
    const spy = vi.spyOn(api, 'rejectMcpAction').mockResolvedValue({ success: true })

    render(<McpApprovalPanel action={sampleAction} accessToken="jwt-token" />)
    fireEvent.click(screen.getByRole('button', { name: /reject/i }))

    await waitFor(() => {
      expect(spy).toHaveBeenCalledWith('mcp-tok-123', 'jwt-token')
    })

    expect(await screen.findByTestId('mcp-approval-rejected')).toBeInTheDocument()
  })
})
