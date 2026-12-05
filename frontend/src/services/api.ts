import { apiUrl } from '../lib/api'

/**
 * API helpers for human-in-the-loop email draft approval workflows.
 */

export async function approveDraft(
  approvalToken: string,
  accessToken: string
): Promise<{ success: boolean; message: string }> {
  const response = await fetch(apiUrl('/api/v1/agents/email/approve'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ approval_token: approvalToken }),
  })

  const data = (await response.json()) as {
    success?: boolean
    message?: string
    error?: { message?: string }
  }

  if (!response.ok) {
    throw new Error(data.error?.message ?? 'Failed to approve email draft.')
  }

  return {
    success: Boolean(data.success),
    message: data.message ?? 'Email approved and queued for send',
  }
}

export async function rejectDraft(
  approvalToken: string,
  accessToken: string
): Promise<{ success: boolean }> {
  const response = await fetch(apiUrl('/api/v1/agents/email/reject'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ approval_token: approvalToken }),
  })

  const data = (await response.json()) as {
    success?: boolean
    error?: { message?: string }
  }

  if (!response.ok) {
    throw new Error(data.error?.message ?? 'Failed to reject email draft.')
  }

  return { success: Boolean(data.success) }
}

export interface McpActionApproveResult {
  status: 'APPROVED'
  approval_token: string
  server_name: string
  tool_name: string
  result_text: string
  summary: string
}

export async function approveMcpAction(
  approvalToken: string,
  toolArguments: Record<string, unknown>,
  accessToken: string
): Promise<McpActionApproveResult> {
  const response = await fetch(apiUrl('/api/v1/connectors/mcp/actions/approve'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      approval_token: approvalToken,
      arguments: toolArguments,
    }),
  })

  const data = (await response.json()) as {
    success?: boolean
    data?: McpActionApproveResult
    error?: { message?: string }
  }

  if (!response.ok || !data.data) {
    throw new Error(data.error?.message ?? 'Failed to approve and execute MCP action.')
  }

  return data.data
}

export async function rejectMcpAction(
  approvalToken: string,
  accessToken: string
): Promise<{ success: boolean }> {
  const response = await fetch(apiUrl('/api/v1/connectors/mcp/actions/reject'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({ approval_token: approvalToken }),
  })

  const data = (await response.json()) as {
    success?: boolean
    error?: { message?: string }
  }

  if (!response.ok) {
    throw new Error(data.error?.message ?? 'Failed to reject MCP action.')
  }

  return { success: Boolean(data.success) }
}
