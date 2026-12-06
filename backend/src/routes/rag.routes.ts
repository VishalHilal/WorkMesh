import { Router, type Request, type Response, type NextFunction } from 'express'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/db.js'
import { isDemoWorkspace } from '../lib/demoGuard.js'
import { env } from '../config/env.js'
import { authenticate, getAuthenticatedCompanyId } from '../middleware/auth.middleware.js'
import { sendRagChat, RagServiceError } from '../services/rag.service.js'
import { runSupervisorAgent, extractUserMemories, AgentServiceError } from '../services/agent.service.js'
import { recordAuditEvent } from '../lib/audit.js'

const ragRouter = Router()

// All RAG routes require authentication
ragRouter.use(authenticate)

const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1, 'Message content cannot be empty'),
})

const createThreadSchema = z.object({
  title: z.string().trim().max(120).optional(),
})

const updateThreadSchema = z.object({
  title: z.string().trim().min(1, 'Title cannot be empty').max(120, 'Title cannot exceed 120 characters'),
})

const messageFeedbackSchema = z.object({
  feedback: z.enum(['up', 'down']).nullable(),
})

const ragChatRequestSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'Query cannot be empty')
    .max(4000, 'Query cannot exceed 4000 characters'),
  thread_id: z.string().trim().optional(),
  top_k: z.coerce.number().int().min(1).max(20).default(5),
  threshold: z.coerce.number().min(0).max(1).default(0.4),
  chat_history: z.array(chatMessageSchema).optional(),
  document_ids: z.array(z.string().min(1)).optional(),
  mode: z.enum(['agent', 'rag']).optional().default('agent'),
  memory_enabled: z.boolean().optional().default(true),
  mcp_server_ids: z.array(z.string().min(1)).optional(),
})

/**
 * GET /api/v1/rag/threads
 * List conversation threads for caller within their tenant company.
 */
ragRouter.get('/threads', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const userId = req.user!.userId

    const threads = await prisma.conversationThread.findMany({
      where: {
        companyId,
        userId,
      },
      orderBy: {
        updatedAt: 'desc',
      },
      include: {
        _count: {
          select: { messages: true },
        },
      },
    })

    res.status(200).json({
      success: true,
      data: threads,
      meta: {
        total: threads.length,
        timestamp: new Date().toISOString(),
      },
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/v1/rag/threads
 * Create a new conversation thread.
 */
ragRouter.post('/threads', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const userId = req.user!.userId

    const parseResult = createThreadSchema.safeParse(req.body ?? {})
    if (!parseResult.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid thread creation payload.',
          details: parseResult.error.flatten().fieldErrors,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const title = parseResult.data.title?.trim() || 'New Conversation'

    const thread = await prisma.conversationThread.create({
      data: {
        companyId,
        userId,
        title,
      },
      include: {
        _count: {
          select: { messages: true },
        },
      },
    })

    res.status(201).json({
      success: true,
      data: thread,
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (err) {
    next(err)
  }
})

/**
 * GET /api/v1/rag/threads/:id
 * Retrieve a specific thread with its ordered chat messages and citations.
 */
ragRouter.get('/threads/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const userId = req.user!.userId
    const id = req.params.id as string

    const thread = await prisma.conversationThread.findFirst({
      where: {
        id,
        companyId,
        userId,
      },
      include: {
        messages: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    })

    if (!thread) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Conversation thread not found.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    res.status(200).json({
      success: true,
      data: thread,
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (err) {
    next(err)
  }
})

/**
 * PATCH /api/v1/rag/threads/:id
 * Rename a conversation thread title.
 */
ragRouter.patch('/threads/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const userId = req.user!.userId
    const id = req.params.id as string

    const parseResult = updateThreadSchema.safeParse(req.body)
    if (!parseResult.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid thread update payload.',
          details: parseResult.error.flatten().fieldErrors,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const existing = await prisma.conversationThread.findFirst({
      where: { id, companyId, userId },
    })

    if (!existing) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Conversation thread not found.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const updated = await prisma.conversationThread.update({
      where: { id },
      data: { title: parseResult.data.title },
    })

    res.status(200).json({
      success: true,
      data: updated,
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (err) {
    next(err)
  }
})

/**
 * DELETE /api/v1/rag/threads/:id
 * Delete a conversation thread and all its messages.
 */
ragRouter.delete('/threads/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const userId = req.user!.userId
    const id = req.params.id as string

    const existing = await prisma.conversationThread.findFirst({
      where: { id, companyId, userId },
    })

    if (!existing) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Conversation thread not found.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    await prisma.conversationThread.delete({
      where: { id },
    })

    res.status(200).json({
      success: true,
      data: { message: 'Conversation thread deleted successfully.' },
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/v1/rag/chat
 * Tenant-scoped RAG question answering over company documents with thread history persistence.
 */
ragRouter.post('/chat', async (req: Request, res: Response) => {
  const companyId = getAuthenticatedCompanyId(req)
  const userId = req.user!.userId

  const parseResult = ragChatRequestSchema.safeParse(req.body)
  if (!parseResult.success) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid RAG chat request payload.',
        details: parseResult.error.flatten().fieldErrors,
      },
      meta: { timestamp: new Date().toISOString() },
    })
    return
  }

  const { query, thread_id, top_k, threshold, chat_history, document_ids, mode, memory_enabled, mcp_server_ids } = parseResult.data

  let activeThreadId = thread_id
  let historyToSend = chat_history

  // If a thread_id is specified, verify ownership and optionally load recent messages
  if (activeThreadId) {
    const thread = await prisma.conversationThread.findFirst({
      where: {
        id: activeThreadId,
        companyId,
        userId,
      },
      include: {
        messages: {
          orderBy: { createdAt: 'desc' },
          take: 10,
        },
      },
    })

    if (!thread) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Conversation thread not found.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    // If client didn't supply inline chat_history, use the persistent thread messages
    if (!historyToSend && thread.messages.length > 0) {
      historyToSend = thread.messages
        .reverse()
        .map((m) => ({
          role: m.role as 'user' | 'assistant',
          content: m.content,
        }))
    }
  } else {
    // Automatically create a new thread for this conversation session
    try {
      const autoTitle = query.length > 35 ? `${query.slice(0, 35).trim()}…` : query.trim()
      const newThread = await prisma.conversationThread.create({
        data: {
          companyId,
          userId,
          title: autoTitle || 'New Conversation',
        },
      })
      activeThreadId = newThread.id
    } catch (createErr) {
      console.warn('Failed to auto-create conversation thread:', createErr)
    }
  }

  try {
    let chatData: {
      query: string
      answer: string
      citations: Array<{
        chunk_id: string
        document_id: string
        chunk_index: number
        snippet: string
        similarity_score: number
      }>
      model: string
      grounded: boolean
      agentHandled: string
      agentPath: string[]
      agentSteps: Array<{
        step: string
        label: string
        status: string
        detail: string
      }>
      iterations: number
      mode: 'agent' | 'rag'
      draft_payload?: {
        approval_token: string
        to: string
        subject: string
        body: string
        cc: string[]
      } | undefined
      artifact_payload?: {
        file_name: string
        mime_type: string
        format: 'csv' | 'xlsx' | 'pdf' | 'png'
        file_size: number
        content_base64: string
      } | undefined
    }

    const isDemo = await isDemoWorkspace(companyId)
    const effectiveMemoryEnabled = memory_enabled && !isDemo

    const savedMemories = effectiveMemoryEnabled
      ? await (prisma.userMemory?.findMany({
          where: { companyId, userId },
          orderBy: { updatedAt: 'desc' },
          take: 15,
          select: { content: true },
        }) ?? Promise.resolve([])).catch(() => [])
      : []
    const userMemories = savedMemories.map((m) => m.content)

    if (mode === 'agent') {
      const activeMcpRows = await (prisma.mcpServer?.findMany({
        where: {
          companyId,
          isActive: true,
          ...(mcp_server_ids !== undefined ? { id: { in: mcp_server_ids } } : {}),
        },
        select: {
          id: true,
          name: true,
          provider: true,
          serverUrl: true,
          transport: true,
          authToken: true,
          discoveredTools: true,
          toolPermissions: true,
        },
      }) ?? Promise.resolve([])).catch(() => [])

      const mcpServers = activeMcpRows.map((s) => ({
        id: s.id,
        name: s.name,
        provider: s.provider,
        server_url: s.serverUrl,
        transport: s.transport,
        auth_token: s.authToken,
        discovered_tools: Array.isArray(s.discoveredTools)
          ? (s.discoveredTools as Array<{ name: string; description: string; input_schema?: Record<string, unknown> }>)
          : [],
        tool_permissions:
          s.toolPermissions && typeof s.toolPermissions === 'object' && !Array.isArray(s.toolPermissions)
            ? (s.toolPermissions as Record<string, string>)
            : {},
      }))

      const agentResult = await runSupervisorAgent({
        company_id: companyId,
        query,
        chat_history: historyToSend,
        document_ids,
        user_memories: userMemories,
        ...(mcpServers.length > 0 ? { mcp_servers: mcpServers } : {}),
      })

      let persistedDraftPayload:
        | {
            approval_token: string
            to: string
            subject: string
            body: string
            cc: string[]
          }
        | undefined

      if (agentResult.draft_payload && agentResult.approval_token) {
        await prisma.emailDraft.create({
          data: {
            companyId,
            userId,
            approvalToken: agentResult.approval_token,
            to: agentResult.draft_payload.to,
            subject: agentResult.draft_payload.subject,
            body: agentResult.draft_payload.body,
            cc: agentResult.draft_payload.cc ?? [],
            status: 'PENDING',
          },
        }).catch(() => {})

        persistedDraftPayload = {
          approval_token: agentResult.approval_token,
          to: agentResult.draft_payload.to,
          subject: agentResult.draft_payload.subject,
          body: agentResult.draft_payload.body,
          cc: agentResult.draft_payload.cc ?? [],
        }
      }

      if (agentResult.mcp_approval_payload && agentResult.approval_token) {
        await prisma.mcpActionApproval
          ?.create({
            data: {
              companyId,
              userId,
              serverId: agentResult.mcp_approval_payload.server_id,
              approvalToken: agentResult.approval_token,
              toolName: agentResult.mcp_approval_payload.tool_name,
              arguments: agentResult.mcp_approval_payload.arguments as Prisma.InputJsonValue,
              status: 'PENDING',
            },
          })
          .catch(() => {})
      }

      chatData = {
        query,
        answer: agentResult.answer,
        citations: agentResult.citations || [],
        model: 'gemini-3.5-flash-lite',
        grounded: (agentResult.citations && agentResult.citations.length > 0) || false,
        agentHandled: agentResult.agent_handled,
        agentPath: agentResult.agent_path,
        agentSteps: agentResult.agent_steps || [],
        iterations: agentResult.iterations,
        mode: 'agent',
        ...(agentResult.pending_approval ? { pending_approval: true } : {}),
        ...(agentResult.approval_token ? { approval_token: agentResult.approval_token } : {}),
        ...(persistedDraftPayload ? { draft_payload: persistedDraftPayload } : {}),
        ...(agentResult.mcp_approval_payload
          ? { mcp_approval_payload: agentResult.mcp_approval_payload }
          : {}),
        ...(agentResult.artifact_payload ? { artifact_payload: agentResult.artifact_payload } : {}),
      }
    } else {
      const activeMcpRows = await (prisma.mcpServer?.findMany({
        where: {
          companyId,
          isActive: true,
          ...(mcp_server_ids !== undefined ? { id: { in: mcp_server_ids } } : {}),
        },
        select: {
          id: true, name: true, provider: true, serverUrl: true,
          transport: true, authToken: true, discoveredTools: true, toolPermissions: true,
        },
      }) ?? Promise.resolve([])).catch(() => [])
      const mcpServers = activeMcpRows.map((s) => ({
        id: s.id,
        name: s.name,
        provider: s.provider,
        server_url: s.serverUrl,
        transport: s.transport,
        auth_token: s.authToken,
        discovered_tools: Array.isArray(s.discoveredTools)
          ? (s.discoveredTools as Array<{ name: string; description: string; input_schema?: Record<string, unknown> }>)
          : [],
        tool_permissions:
          s.toolPermissions && typeof s.toolPermissions === 'object' && !Array.isArray(s.toolPermissions)
            ? (s.toolPermissions as Record<string, string>)
            : {},
      }))

      const ragResult = await sendRagChat({
        company_id: companyId,
        query,
        top_k,
        threshold,
        chat_history: historyToSend,
        document_ids,
        user_memories: userMemories,
        ...(mcpServers.length > 0 ? { mcp_servers: mcpServers } : {}),
      })

      chatData = {
        query: ragResult.query,
        answer: ragResult.answer,
        citations: ragResult.citations || [],
        model: ragResult.model,
        grounded: ragResult.grounded,
        agentHandled: 'knowledge_agent',
        agentPath: ['knowledge_agent'],
        agentSteps: ragResult.agent_steps || [],
        iterations: 1,
        mode: 'rag',
      }
    }

    // Persist user message and assistant answer to thread
    let assistantMessageId: string | undefined
    if (activeThreadId) {
      try {
        const [, assistantMsg] = await prisma.$transaction([
          prisma.threadMessage.create({
            data: {
              threadId: activeThreadId,
              role: 'user',
              content: query,
            },
          }),
          prisma.threadMessage.create({
            data: {
              threadId: activeThreadId,
              role: 'assistant',
              content: chatData.answer,
              citations: (chatData.citations as unknown as Prisma.InputJsonValue) ?? Prisma.JsonNull,
            },
          }),
          prisma.conversationThread.update({
            where: { id: activeThreadId },
            data: { updatedAt: new Date() },
          }),
        ])
        assistantMessageId = assistantMsg?.id
      } catch (saveErr) {
        console.warn('Failed to persist thread message:', saveErr)
      }
    }

    // Async best-effort long-term memory extraction scoped to (companyId, userId)
    if (effectiveMemoryEnabled && typeof extractUserMemories === 'function') {
      void extractUserMemories(query)
        .then(async (extracted) => {
          if (!extracted.length || !prisma.userMemory) return
          const existingSet = new Set(userMemories.map((m) => m.toLowerCase()))
          for (const item of extracted) {
            if (existingSet.has(item.content.toLowerCase())) continue
            await prisma.userMemory.create({
              data: {
                companyId,
                userId,
                category: item.category,
                content: item.content,
              },
            })
            existingSet.add(item.content.toLowerCase())
          }
        })
        .catch(() => {})
    }

    res.status(200).json({
      success: true,
      data: {
        ...chatData,
        thread_id: activeThreadId,
        threadId: activeThreadId,
        ...(assistantMessageId ? { messageId: assistantMessageId } : {}),
      },
      meta: { timestamp: new Date().toISOString() },
    })

    if (mode === 'agent') {
      void recordAuditEvent({
        companyId,
        userId,
        action: 'AGENT_WORKFLOW_EXECUTED',
        entityType: 'AgentChat',
        entityId: activeThreadId ?? null,
        details: {
          queryLength: query.length,
          agentHandled: chatData.agentHandled,
          agentPath: chatData.agentPath,
          iterations: chatData.iterations,
          citationsCount: chatData.citations?.length ?? 0,
          threadId: activeThreadId ?? null,
          mode: 'agent',
        },
        ipAddress: req.ip || req.socket.remoteAddress,
      }).catch(() => {})
    } else {
      void recordAuditEvent({
        companyId,
        userId,
        action: 'RAG_QUERY_EXECUTED',
        entityType: 'RagChat',
        entityId: activeThreadId ?? null,
        details: {
          queryLength: query.length,
          citationsCount: chatData.citations?.length ?? 0,
          threadId: activeThreadId ?? null,
          top_k,
          threshold,
          mode: 'rag',
        },
        ipAddress: req.ip || req.socket.remoteAddress,
      }).catch(() => {})
    }
  } catch (err: unknown) {
    if (err instanceof RagServiceError || err instanceof AgentServiceError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const message = err instanceof Error ? err.message : 'Internal RAG error'
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: `An unexpected error occurred while processing the RAG request: ${message}`,
      },
      meta: { timestamp: new Date().toISOString() },
    })
  }
})

/**
 * POST /api/v1/rag/chat/stream
 * Stream agent steps and LLM tokens over Server-Sent Events (SSE).
 */
ragRouter.post('/chat/stream', async (req: Request, res: Response) => {
  const companyId = getAuthenticatedCompanyId(req)
  const userId = req.user!.userId

  const parseResult = ragChatRequestSchema.safeParse(req.body)
  if (!parseResult.success) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid RAG chat request payload.',
        details: parseResult.error.flatten().fieldErrors,
      },
      meta: { timestamp: new Date().toISOString() },
    })
    return
  }

  const { query, thread_id, top_k, threshold, chat_history, document_ids, mode, memory_enabled, mcp_server_ids } = parseResult.data
  let activeThreadId = thread_id
  let historyToSend = chat_history

  if (activeThreadId) {
    const thread = await prisma.conversationThread.findFirst({
      where: { id: activeThreadId, companyId, userId },
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 10 } },
    })
    if (!thread) {
      res.status(404).json({
        error: { code: 'NOT_FOUND', message: 'Conversation thread not found.' },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }
    if (!historyToSend && thread.messages.length > 0) {
      historyToSend = thread.messages
        .reverse()
        .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
    }
  } else {
    try {
      const autoTitle = query.length > 35 ? `${query.slice(0, 35).trim()}…` : query.trim()
      const newThread = await prisma.conversationThread.create({
        data: { companyId, userId, title: autoTitle || 'New Conversation' },
      })
      activeThreadId = newThread.id
    } catch (createErr) {
      console.warn('Failed to auto-create conversation thread:', createErr)
    }
  }

  const isDemo = await isDemoWorkspace(companyId)
  const effectiveMemoryEnabled = memory_enabled && !isDemo

  const savedMemories = effectiveMemoryEnabled
    ? await (prisma.userMemory?.findMany({
        where: { companyId, userId },
        orderBy: { updatedAt: 'desc' },
        take: 15,
        select: { content: true },
      }) ?? Promise.resolve([])).catch(() => [])
    : []
  const userMemories = savedMemories.map((m) => m.content)

  // Persist user message before streaming so a dropped/aborted stream never loses the turn
  if (activeThreadId) {
    try {
      await prisma.$transaction([
        prisma.threadMessage.create({
          data: { threadId: activeThreadId, role: 'user', content: query },
        }),
        prisma.conversationThread.update({
          where: { id: activeThreadId },
          data: { updatedAt: new Date() },
        }),
      ])
    } catch (saveErr) {
      console.warn('Failed to persist user message before stream:', saveErr)
    }
  }

  const targetUrl =
    mode === 'agent'
      ? `${env.AI_SERVICE_URL}/api/v1/agents/stream`
      : `${env.AI_SERVICE_URL}/api/v1/chat/stream`

  const activeMcpRows = await (prisma.mcpServer?.findMany({
    where: {
      companyId,
      isActive: true,
      ...(mcp_server_ids !== undefined ? { id: { in: mcp_server_ids } } : {}),
    },
    select: {
      id: true,
      name: true,
      provider: true,
      serverUrl: true,
      transport: true,
      authToken: true,
      discoveredTools: true,
      toolPermissions: true,
    },
  }) ?? Promise.resolve([])).catch(() => [])

  const mcpServers = activeMcpRows.map((s) => ({
    id: s.id,
    name: s.name,
    provider: s.provider,
    server_url: s.serverUrl,
    transport: s.transport,
    auth_token: s.authToken,
    discovered_tools: Array.isArray(s.discoveredTools)
      ? (s.discoveredTools as Array<{ name: string; description: string; input_schema?: Record<string, unknown> }>)
      : [],
    tool_permissions:
      s.toolPermissions && typeof s.toolPermissions === 'object' && !Array.isArray(s.toolPermissions)
        ? (s.toolPermissions as Record<string, string>)
        : {},
  }))

  const payload =
    mode === 'agent'
      ? {
          company_id: companyId,
          query,
          chat_history: historyToSend,
          document_ids,
          user_memories: userMemories,
          ...(mcpServers.length > 0 ? { mcp_servers: mcpServers } : {}),
        }
      : {
          company_id: companyId,
          query,
          top_k,
          threshold,
          chat_history: historyToSend,
          document_ids,
           user_memories: userMemories,
           ...(mcpServers.length > 0 ? { mcp_servers: mcpServers } : {}),
         }

   res.setHeader('Content-Type', 'text/event-stream; charset=utf-8')
  res.setHeader('Cache-Control', 'no-cache, no-transform')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')
  res.flushHeaders()

  const writeSse = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }

  try {
    const ac = new AbortController()
    res.on('close', () => {
      if (!res.writableEnded) ac.abort()
    })

    const upstream = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Key': env.INTERNAL_API_KEY,
      },
      body: JSON.stringify(payload),
      signal: ac.signal,
    })

    if (!upstream.ok || !upstream.body) {
      writeSse('error', { message: `AI service stream returned HTTP ${upstream.status}` })
      res.end()
      return
    }

    const reader = upstream.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { value, done } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split('\n\n')
      buffer = blocks.pop() ?? ''

      for (const block of blocks) {
        if (!block.trim()) continue
        let eventName = 'message'
        const dataLines: string[] = []
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim()
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).trim())
          }
        }
        if (dataLines.length === 0) continue

        let parsed: Record<string, unknown>
        try {
          parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
        } catch {
          continue
        }

        if (eventName !== 'done') {
          writeSse(eventName, parsed)
          continue
        }

        const draftObj = parsed.draft_payload as
          | { to: string; subject: string; body: string; cc?: string[] }
          | null
          | undefined
        const approvalToken = typeof parsed.approval_token === 'string' ? parsed.approval_token : null

        let persistedDraft:
          | { approval_token: string; to: string; subject: string; body: string; cc: string[] }
          | undefined
        if (draftObj && approvalToken) {
          await prisma.emailDraft
            .create({
              data: {
                companyId,
                userId,
                approvalToken,
                to: draftObj.to,
                subject: draftObj.subject,
                body: draftObj.body,
                cc: draftObj.cc ?? [],
                status: 'PENDING',
              },
            })
            .catch(() => {})
          persistedDraft = {
            approval_token: approvalToken,
            to: draftObj.to,
            subject: draftObj.subject,
            body: draftObj.body,
            cc: draftObj.cc ?? [],
          }
        }

        const mcpApprovalObj = parsed.mcp_approval_payload as
          | {
              approval_token?: string
              server_id: string
              server_name: string
              provider?: string
              tool_name: string
              tool_description?: string
              arguments: Record<string, unknown>
              input_schema?: Record<string, unknown>
            }
          | null
          | undefined

        if (mcpApprovalObj && approvalToken) {
          await prisma.mcpActionApproval
            ?.create({
              data: {
                companyId,
                userId,
                serverId: mcpApprovalObj.server_id,
                approvalToken,
                toolName: mcpApprovalObj.tool_name,
                arguments: (mcpApprovalObj.arguments ?? {}) as Prisma.InputJsonValue,
                status: 'PENDING',
              },
            })
            .catch(() => {})
        }

        const finalAnswer = typeof parsed.answer === 'string' ? parsed.answer : ''
        const citations = Array.isArray(parsed.citations) ? parsed.citations : []

        let assistantMessageId: string | undefined
        if (activeThreadId) {
          try {
            const [assistantMsg] = await prisma.$transaction([
              prisma.threadMessage.create({
                data: {
                  threadId: activeThreadId,
                  role: 'assistant',
                  content: finalAnswer,
                  citations: (citations as unknown as Prisma.InputJsonValue) ?? Prisma.JsonNull,
                },
              }),
              prisma.conversationThread.update({
                where: { id: activeThreadId },
                data: { updatedAt: new Date() },
              }),
            ])
            assistantMessageId = assistantMsg?.id
          } catch (saveErr) {
            console.warn('Failed to persist streamed assistant message:', saveErr)
          }
        }

        if (effectiveMemoryEnabled && typeof extractUserMemories === 'function') {
          void extractUserMemories(query)
            .then(async (extracted) => {
              if (!extracted.length || !prisma.userMemory) return
              const existingSet = new Set(userMemories.map((m) => m.toLowerCase()))
              for (const item of extracted) {
                if (existingSet.has(item.content.toLowerCase())) continue
                await prisma.userMemory.create({
                  data: { companyId, userId, category: item.category, content: item.content },
                })
                existingSet.add(item.content.toLowerCase())
              }
            })
            .catch(() => {})
        }

        writeSse('done', {
          ...parsed,
          // AI service sends snake_case; the UI expects the same camelCase as /rag/chat
          agentHandled: parsed.agent_handled,
          agentPath: parsed.agent_path,
          agentSteps: parsed.agent_steps,
          mode,
          thread_id: activeThreadId,
          threadId: activeThreadId,
          ...(assistantMessageId ? { messageId: assistantMessageId } : {}),
          ...(persistedDraft ? { draft_payload: persistedDraft } : {}),
        })
      }
    }
    res.end()
  } catch (err: unknown) {
    if (res.destroyed || res.writableEnded) return
    const msg = err instanceof Error ? err.message : 'Streaming connection failed'
    writeSse('error', { message: msg })
    res.end()
  }
})

/**
 * PATCH /api/v1/rag/messages/:id/feedback
 * Persist or clear thumbs-up / thumbs-down feedback for an assistant message owned by the caller.
 */
ragRouter.patch('/messages/:id/feedback', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const userId = req.user!.userId
    const id = req.params.id as string

    const parseResult = messageFeedbackSchema.safeParse(req.body)
    if (!parseResult.success) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid feedback value. Expected "up", "down", or null.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const existing = await prisma.threadMessage.findFirst({
      where: {
        id,
        role: 'assistant',
        thread: {
          companyId,
          userId,
        },
      },
      select: { id: true },
    })

    if (!existing) {
      res.status(404).json({
        error: {
          code: 'NOT_FOUND',
          message: 'Assistant message not found.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const updated = await prisma.threadMessage.update({
      where: { id },
      data: {
        feedback: parseResult.data.feedback,
        feedbackAt: parseResult.data.feedback ? new Date() : null,
      },
      select: {
        id: true,
        feedback: true,
        feedbackAt: true,
      },
    })

    res.status(200).json({
      success: true,
      data: updated,
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (err) {
    next(err)
  }
})

/**
 * GET /api/v1/rag/analytics/quality
 * Tenant-scoped assistant answer quality metrics for Admins and Managers.
 */
ragRouter.get('/analytics/quality', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const companyId = getAuthenticatedCompanyId(req)
    const role = req.user?.role
    if (role !== 'ADMIN' && role !== 'SUPER_ADMIN' && role !== 'MANAGER') {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: 'Only Admins or Managers can view AI assistant quality metrics.',
        },
        meta: { timestamp: new Date().toISOString() },
      })
      return
    }

    const isDemo = await isDemoWorkspace(companyId)
    const threadScope = isDemo ? { companyId, userId: req.user!.userId } : { companyId }

    const [totalAssistantMessages, thumbsUp, thumbsDown, recentNegativeRows] = await Promise.all([
      prisma.threadMessage.count({
        where: {
          role: 'assistant',
          thread: threadScope,
        },
      }),
      prisma.threadMessage.count({
        where: {
          role: 'assistant',
          feedback: 'up',
          thread: threadScope,
        },
      }),
      prisma.threadMessage.count({
        where: {
          role: 'assistant',
          feedback: 'down',
          thread: threadScope,
        },
      }),
      prisma.threadMessage.findMany({
        where: {
          role: 'assistant',
          feedback: 'down',
          thread: threadScope,
        },
        orderBy: { feedbackAt: 'desc' },
        take: 5,
        select: {
          id: true,
          threadId: true,
          content: true,
          feedbackAt: true,
          thread: {
            select: {
              title: true,
              user: {
                select: {
                  firstName: true,
                  lastName: true,
                  email: true,
                },
              },
            },
          },
        },
      }),
    ])

    const ratedCount = thumbsUp + thumbsDown
    const helpfulRate = ratedCount > 0 ? Math.round((thumbsUp / ratedCount) * 100) : null

    res.status(200).json({
      success: true,
      data: {
        totalAssistantMessages,
        thumbsUp,
        thumbsDown,
        helpfulRate,
        recentNegative: recentNegativeRows.map((row) => ({
          id: row.id,
          threadId: row.threadId,
          threadTitle: row.thread?.title ?? 'Conversation',
          userName:
            `${row.thread?.user?.firstName ?? ''} ${row.thread?.user?.lastName ?? ''}`.trim() ||
            row.thread?.user?.email ||
            'Employee',
          contentPreview: row.content.slice(0, 140),
          feedbackAt: row.feedbackAt,
        })),
      },
      meta: { timestamp: new Date().toISOString() },
    })
  } catch (err) {
    next(err)
  }
})

export { ragRouter }
