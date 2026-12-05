export interface Citation {
  chunk_id: string
  document_id: string
  chunk_index: number
  snippet: string
  similarity_score: number
}

export interface EmailDraftPayload {
  approval_token: string
  to: string
  subject: string
  body: string
  cc: string[]
}

export interface McpApprovalPayload {
  approval_token: string
  server_id: string
  server_name: string
  provider?: string
  tool_name: string
  tool_description?: string
  arguments: Record<string, unknown>
  input_schema?: Record<string, unknown>
}

export interface ArtifactPayload {
  file_name: string
  mime_type: string
  format: 'csv' | 'xlsx' | 'pdf' | 'png'
  file_size: number
  content_base64: string
}

export interface AgentStep {
  step: string
  label: string
  status: string
  detail: string
}

export interface ChatMessage {
  id: string
  persistedMessageId?: string
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[]
  model?: string
  grounded?: boolean
  timestamp: string
  feedback?: 'up' | 'down' | null
  feedbackAt?: string | null
  agentHandled?: 'knowledge_agent' | 'office_agent' | 'supervisor' | string
  agentPath?: string[]
  agentSteps?: AgentStep[]
  iterations?: number
  mode?: 'rag' | 'agent'
  draft_payload?: EmailDraftPayload
  mcp_approval_payload?: McpApprovalPayload
  artifact_payload?: ArtifactPayload
}

export interface ConversationThreadItem {
  id: string
  companyId: string
  userId: string
  title: string
  createdAt: string
  updatedAt: string
  _count?: {
    messages: number
  }
}

export interface ThreadMessageItem {
  id: string
  threadId: string
  role: 'user' | 'assistant'
  content: string
  citations?: Citation[] | null
  feedback?: 'up' | 'down' | null
  feedbackAt?: string | null
  createdAt: string
}

export interface ThreadDetail extends ConversationThreadItem {
  messages: ThreadMessageItem[]
}

export interface RagChatResponse {
  success: boolean
  data: {
    query: string
    answer: string
    citations: Citation[]
    model: string
    grounded: boolean
    thread_id?: string
    threadId?: string
    messageId?: string
    agentHandled?: 'knowledge_agent' | 'office_agent' | 'supervisor' | string
    agentPath?: string[]
    agentSteps?: AgentStep[]
    iterations?: number
    mode?: 'rag' | 'agent'
    draft_payload?: EmailDraftPayload
    mcp_approval_payload?: McpApprovalPayload
    artifact_payload?: ArtifactPayload
  }
  meta: {
    timestamp: string
  }
}

export interface RagQualityMetrics {
  totalAssistantMessages: number
  thumbsUp: number
  thumbsDown: number
  helpfulRate: number | null
  recentNegative: Array<{
    id: string
    threadId: string
    threadTitle: string
    userName: string
    contentPreview: string
    feedbackAt: string | null
  }>
}
