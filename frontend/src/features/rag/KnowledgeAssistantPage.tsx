import { isValidElement, memo, useMemo, useState, useRef, useEffect, useCallback, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import {
  Sparkles,
  Send,
  ShieldCheck,
  FileText,
  Copy,
  Check,
  ThumbsUp,
  ThumbsDown,
  Info,
  CornerDownRight,
  MessageSquare,
  Plus,
  Trash2,
  Edit3,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  Loader2,
  Bot,
  BookOpen,
  FileEdit,
  Workflow,
  Mic,
  MicOff,
  Volume2,
  Square,
  Upload,
  Plug,
  ChevronRight,
  ArrowLeft,
} from 'lucide-react'
import { useAuth, useToast } from '../../context'
import { isDemoWorkspaceUser } from '../../context/AuthContext'
import { toUserFriendlyError } from '../../lib/errors'
import { apiUrl } from '../../lib/api'
import { AppShell } from '../../components/AppShell'
import { DocumentUploadModal } from '../documents/DocumentUploadModal'
import { SourceDrawer } from './SourceDrawer'
import { EmailDraftPanel } from './EmailDraftPanel'
import { McpApprovalPanel } from './McpApprovalPanel'
import { AgentStepsTimeline } from './AgentStepsTimeline'
import { ArtifactDownloadCard } from './ArtifactDownloadCard'
import { MermaidDiagramCard } from './MermaidDiagramCard'
import { useVoiceInteraction } from './useVoiceInteraction'
import type { ChatMessage, Citation, ConversationThreadItem, ThreadDetail, RagChatResponse } from './types'

const MARKDOWN_REMARK_PLUGINS = [remarkGfm]

function formatMarkdownWithCitations(content: string, citations?: Citation[]) {
  if (!citations || citations.length === 0) {
    // Hide raw [Source: ...] markers (including a half-streamed one) until citations arrive
    return content.replace(/\[Source:[^\]]*\]?/g, '')
  }
  const idToNum = new Map(citations.map((c, i) => [c.chunk_id, i + 1]))

  return content.replace(/\[Source:\s*([^\]]+)\]/g, (_, ids) => {
    const parts = ids
      .split(',')
      .map((id: string) => {
        const cleanId = id.trim()
        const num = idToNum.get(cleanId)
        return num ? `[${num}](#cite-${cleanId})` : ''
      })
      .filter(Boolean)
    return parts.length > 0 ? parts.join(' ') : ''
  })
}

const MarkdownMessageBody = memo(function MarkdownMessageBody({
  content,
  citations,
  onSelectCitation,
}: {
  content: string
  citations?: Citation[]
  onSelectCitation: (citation: Citation) => void
}) {
  const components = useMemo<Components>(
    () => ({
      a: ({ href, children }) => {
        if (href?.startsWith('#cite-')) {
          const chunkId = href.replace('#cite-', '')
          const citation = citations?.find((c) => c.chunk_id === chunkId)
          return (
            <button
              type="button"
              onClick={() => citation && onSelectCitation(citation)}
              className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 mx-0.5 text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded transition-colors cursor-pointer align-baseline"
              title={citation ? `Source from document ${citation.document_id}` : 'Source citation'}
            >
              {children}
            </button>
          )
        }
        return (
          <a
            href={href}
            target="_blank"
            rel="noreferrer noopener"
            className="text-indigo-600 hover:text-indigo-800 underline font-medium"
          >
            {children}
          </a>
        )
      },
      p: ({ children }) => <p className="mb-3 last:mb-0">{children}</p>,
      ul: ({ children }) => <ul className="list-disc pl-5 mb-3 space-y-1">{children}</ul>,
      ol: ({ children }) => <ol className="list-decimal pl-5 mb-3 space-y-1">{children}</ol>,
      li: ({ children }) => <li className="pl-0.5">{children}</li>,
      pre: ({ children }) => {
        if (
          isValidElement<{ className?: string }>(children) &&
          children.props?.className?.includes('language-mermaid')
        ) {
          return <>{children}</>
        }
        return (
          <pre className="my-3 overflow-x-auto rounded-xl bg-slate-900 p-3.5 text-slate-100 text-xs font-mono">
            {children}
          </pre>
        )
      },
      code: ({ className, children }) => {
        const match = /language-(\w+)/.exec(className || '')
        if (match?.[1] === 'mermaid') {
          return <MermaidDiagramCard chart={String(children).replace(/\n$/, '')} />
        }
        if (match) {
          return <code className={className}>{children}</code>
        }
        return (
          <code className="px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-800 font-mono text-[11px]">
            {children}
          </code>
        )
      },
    }),
    [citations, onSelectCitation]
  )

  const formatted = useMemo(
    () => formatMarkdownWithCitations(content, citations),
    [content, citations]
  )

  return (
    <ReactMarkdown remarkPlugins={MARKDOWN_REMARK_PLUGINS} components={components}>
      {formatted}
    </ReactMarkdown>
  )
})

const STARTER_PROMPTS = [
  'What is our sick leave and annual vacation policy?',
  'How do employees submit expense reports for reimbursement?',
  'What are the mandatory information security guidelines?',
  'Summarize our core code of conduct and remote work rules.',
]

export function KnowledgeAssistantPage() {
  const { user, accessToken } = useAuth()
  const isDemoWorkspace = isDemoWorkspaceUser(user)
  const { showToast } = useToast()
  const location = useLocation()
  const initialPromptFromNav = (location.state as { initialPrompt?: string } | null)?.initialPrompt ?? ''
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [inputValue, setInputValue] = useState(initialPromptFromNav)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedCitation, setSelectedCitation] = useState<Citation | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Record<string, 'up' | 'down' | undefined>>({})
  const chatMode = 'agent' as const

  // Conversation Threads State
  const [threads, setThreads] = useState<ConversationThreadItem[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [isSidebarOpen, setIsSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  )
  const [isSidebarRendered, setIsSidebarRendered] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  )

  const setSidebarVisible = useCallback((open: boolean) => {
    if (open) {
      setIsSidebarRendered(true)
      window.requestAnimationFrame(() => setIsSidebarOpen(true))
    } else {
      setIsSidebarOpen(false)
    }
  }, [])

  useEffect(() => {
    if (!isSidebarOpen && isSidebarRendered) {
      const timer = window.setTimeout(() => setIsSidebarRendered(false), 220)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [isSidebarOpen, isSidebarRendered])
  const [searchThread, setSearchThread] = useState('')
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [isLoadingThreads, setIsLoadingThreads] = useState(false)

  // Document Scope Picker, Connectors Toggle & Quick Upload State
  const [selectedDocs, setSelectedDocs] = useState<Array<{ id: string; title: string; fileName: string }>>([])
  const [docPickerOpen, setDocPickerOpen] = useState(false)
  const [pickerTab, setPickerTab] = useState<'main' | 'connectors'>('main')
  const [availableDocs, setAvailableDocs] = useState<Array<{ id: string; title: string; fileName: string }>>([])
  const [docSearch, setDocSearch] = useState('')
  const [isLoadingDocs, setIsLoadingDocs] = useState(false)
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [mcpServers, setMcpServers] = useState<
    Array<{ id: string; name: string; provider: string; isActive: boolean; discoveredTools?: Array<{ name: string }> }>
  >([])
  const [enabledMcpIds, setEnabledMcpIds] = useState<string[]>([])
  const [memoryToggle, setMemoryToggle] = useState<boolean>(() => {
    try {
      return typeof window === 'undefined' || window.localStorage?.getItem('workmesh_memory_enabled') !== 'false'
    } catch {
      return true
    }
  })

  const loadMcpConnectors = useCallback(async () => {
    if (!accessToken) return
    try {
      const res = await fetch(apiUrl('/api/v1/connectors/mcp'), {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!res.ok) return
      const body = await res.json()
      const list = Array.isArray(body?.data) ? body.data : []
      const activeList = list.filter((s: { isActive?: boolean }) => s.isActive !== false)
      setMcpServers(activeList)
      setEnabledMcpIds((prev) =>
        prev.length > 0
          ? prev.filter((id) => activeList.some((s: { id: string }) => s.id === id))
          : activeList.map((s: { id: string }) => s.id)
      )
    } catch {
      // Best-effort fetch
    }
  }, [accessToken])

  useEffect(() => {
    if (!accessToken) return
    let cancelled = false
    fetch(apiUrl('/api/v1/connectors/mcp'), {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body) return
        const list = Array.isArray(body?.data) ? body.data : []
        const activeList = list.filter((s: { isActive?: boolean }) => s.isActive !== false)
        setMcpServers(activeList)
        setEnabledMcpIds((prev) =>
          prev.length > 0
            ? prev.filter((id) => activeList.some((s: { id: string }) => s.id === id))
            : activeList.map((s: { id: string }) => s.id)
        )
      })
      .catch(() => {
        // Best-effort fetch
      })
    return () => {
      cancelled = true
    }
  }, [accessToken])

  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const flushRef = useRef<(() => void) | null>(null)
  const sendQueryRef = useRef<(q: string) => Promise<void>>(async () => {})
  const voiceModeRef = useRef(false)
  const prevLoadingRef = useRef(false)
  const lastAutoSpokenIdRef = useRef<string | null>(null)

  const {
    voiceMode,
    isListening,
    speakingMessageId,
    startListening,
    stopListening,
    speak,
    stopSpeaking,
  } = useVoiceInteraction({
    onInterimTranscript: (text) => setInputValue(text),
    onFinalTranscript: (text) => {
      setInputValue(text)
      if (voiceModeRef.current) {
        void sendQueryRef.current(text)
      }
    },
    onError: (msg) => showToast(msg, 'error'),
  })

  useEffect(() => {
    voiceModeRef.current = voiceMode
  }, [voiceMode])

  // Abort any in-flight stream when leaving the page
  useEffect(() => () => abortRef.current?.abort(), [])

  const handleStop = () => {
    abortRef.current?.abort()
  }

  // Fetch threads for authenticated user
  const fetchThreads = useCallback(async () => {
    if (!accessToken) return
    setIsLoadingThreads(true)
    try {
      const res = await fetch(apiUrl('/api/v1/rag/threads'), {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (res.ok) {
        const body = await res.json()
        setThreads(body.data || [])
      }
    } catch {
      // Best-effort fetch
    } finally {
      setIsLoadingThreads(false)
    }
  }, [accessToken])

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchThreads()
    }, 50)
    return () => clearTimeout(timer)
  }, [fetchThreads])

  // Scroll only the inner chat container to bottom when messages exist (never scroll outer mobile viewport)
  useEffect(() => {
    const el = messagesContainerRef.current
    if (!el || messages.length === 0) return
    el.scrollTop = el.scrollHeight
  }, [messages, isLoading])

  // Select and load a thread
  const handleSelectThread = async (threadId: string) => {
    if (threadId === activeThreadId || !accessToken) return
    setError(null)
    setIsLoading(true)
    setActiveThreadId(threadId)

    try {
      const res = await fetch(apiUrl(`/api/v1/rag/threads/${threadId}`), {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      const body: { success: boolean; data: ThreadDetail } = await res.json()
      if (!res.ok) {
        throw new Error('Failed to load conversation thread.')
      }

      const loadedMessages: ChatMessage[] = (body.data.messages || []).map((m) => ({
        id: m.id,
        persistedMessageId: m.id,
        role: m.role,
        content: m.content,
        citations: (m.citations as Citation[] | null) || undefined,
        feedback: m.feedback ?? null,
        feedbackAt: m.feedbackAt ?? null,
        timestamp: m.createdAt,
      }))

      const nextFeedback: Record<string, 'up' | 'down' | undefined> = {}
      for (const m of body.data.messages || []) {
        if (m.feedback === 'up' || m.feedback === 'down') {
          nextFeedback[m.id] = m.feedback
        }
      }

      setMessages(loadedMessages)
      setFeedback(nextFeedback)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading conversation.')
    } finally {
      setIsLoading(false)
      inputRef.current?.focus()
    }
  }

  // Start a fresh conversation
  const handleNewChat = () => {
    setActiveThreadId(null)
    setMessages([])
    setError(null)
    setInputValue('')
    inputRef.current?.focus()
  }

  // Delete a thread
  const handleDeleteThread = async (threadId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!accessToken) return

    try {
      const res = await fetch(apiUrl(`/api/v1/rag/threads/${threadId}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (res.ok) {
        setThreads((prev) => prev.filter((t) => t.id !== threadId))
        if (activeThreadId === threadId) {
          handleNewChat()
        }
      }
    } catch {
      // Best-effort delete
    }
  }

  // Save renamed thread title
  const handleSaveRename = async (threadId: string, e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!editingTitle.trim() || !accessToken) {
      setEditingThreadId(null)
      return
    }

    try {
      const res = await fetch(apiUrl(`/api/v1/rag/threads/${threadId}`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ title: editingTitle.trim() }),
      })
      if (res.ok) {
        const body = await res.json()
        setThreads((prev) =>
          prev.map((t) => (t.id === threadId ? { ...t, title: body.data.title } : t))
        )
      }
    } catch {
      // Best-effort rename
    } finally {
      setEditingThreadId(null)
    }
  }

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      setTimeout(() => setCopiedId(null), 2000)
    } catch {
      // Ignore
    }
  }

  const handleSendQuery = async (queryText: string) => {
    const trimmed = queryText.trim()
    if (!trimmed || !accessToken || isLoading) return

    setError(null)
    const userMsgId = `user-${crypto.randomUUID()}`
    const userMessage: ChatMessage = {
      id: userMsgId,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    }

    setMessages((prev) => [...prev, userMessage])
    setInputValue('')
    setIsLoading(true)

    const controller = new AbortController()
    abortRef.current = controller
    let streamingAssistantId: string | null = null

    // Build chat history context
    const chatHistory = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }))

    let memoryEnabled = true
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function') {
        memoryEnabled = window.localStorage.getItem('workmesh_memory_enabled') !== 'false'
      }
    } catch {
      memoryEnabled = true
    }

    const requestBody = JSON.stringify({
      query: trimmed,
      thread_id: activeThreadId || undefined,
      top_k: 5,
      threshold: 0.4,
      chat_history: chatHistory,
      document_ids: selectedDocs.length > 0 ? selectedDocs.map((d) => d.id) : undefined,
      mode: chatMode,
      memory_enabled: memoryEnabled,
      ...(mcpServers.length > 0 ? { mcp_server_ids: enabledMcpIds } : {}),
    })

    try {
      const streamRes = await fetch(apiUrl('/api/v1/rag/chat/stream'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: requestBody,
        signal: controller.signal,
      }).catch(() => null)

      if (controller.signal.aborted) return

      const contentType = streamRes?.headers?.get?.('content-type') ?? ''
      if (streamRes && streamRes.ok && contentType.includes('text/event-stream') && streamRes.body) {
        const assistantId = `assistant-${crypto.randomUUID()}`
        streamingAssistantId = assistantId
        setMessages((prev) => [
          ...prev,
          {
            id: assistantId,
            role: 'assistant',
            content: '',
            agentSteps: [],
            timestamp: new Date().toISOString(),
            mode: chatMode,
          },
        ])

        // Batch tokens: one state update per animation frame instead of per token
        let pendingTokens = ''
        let rafId = 0
        const flushTokens = () => {
          if (rafId) {
            cancelAnimationFrame(rafId)
            rafId = 0
          }
          if (!pendingTokens) return
          const chunk = pendingTokens
          pendingTokens = ''
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantId ? { ...m, content: m.content + chunk } : m))
          )
        }
        flushRef.current = flushTokens
        const reader = streamRes.body.getReader()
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

            let payload: Record<string, unknown>
            try {
              payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>
            } catch {
              continue
            }

            if (eventName === 'step') {
              const stepItem = payload as unknown as NonNullable<ChatMessage['agentSteps']>[number]
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantId) return m
                  const steps = m.agentSteps ?? []
                  // Same step id + label = status update (running -> passed)
                  const i = steps.findIndex(
                    (s) => s.step === stepItem.step && s.label === stepItem.label
                  )
                  return {
                    ...m,
                    agentSteps:
                      i === -1
                        ? [...steps, stepItem]
                        : steps.map((s, idx) => (idx === i ? stepItem : s)),
                  }
                })
              )
            } else if (eventName === 'token') {
              const delta = typeof payload.text === 'string' ? payload.text : ''
              if (delta) {
                pendingTokens += delta
                if (!rafId) rafId = requestAnimationFrame(flushTokens)
              }
            } else if (eventName === 'error') {
              throw new Error(
                typeof payload.message === 'string' ? payload.message : 'Streaming error occurred.'
              )
            } else if (eventName === 'done') {
              flushTokens()
              const doneData = payload as unknown as RagChatResponse['data']
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantId
                    ? {
                        ...m,
                        ...(doneData.messageId ? { persistedMessageId: doneData.messageId } : {}),
                        content: doneData.answer ?? m.content,
                        citations: doneData.citations ?? [],
                        model: doneData.model,
                        grounded: doneData.grounded,
                        agentHandled: doneData.agentHandled,
                        agentPath: doneData.agentPath,
                        agentSteps: doneData.agentSteps ?? m.agentSteps,
                        iterations: doneData.iterations,
                        mode: doneData.mode || chatMode,
                        ...(doneData.draft_payload ? { draft_payload: doneData.draft_payload } : {}),
                        ...(doneData.mcp_approval_payload
                          ? { mcp_approval_payload: doneData.mcp_approval_payload }
                          : {}),
                        ...(doneData.artifact_payload
                          ? { artifact_payload: doneData.artifact_payload }
                          : {}),
                      }
                    : m
                )
              )

              if (doneData.thread_id && doneData.thread_id !== activeThreadId) {
                setActiveThreadId(doneData.thread_id)
                fetchThreads()
              }
            }
          }
        }
        flushTokens()
        return
      }

      // Fallback to standard JSON endpoint if SSE is unavailable
      const response = await fetch(apiUrl('/api/v1/rag/chat'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: requestBody,
        signal: controller.signal,
      })

      const result = (await response.json()) as RagChatResponse & { error?: { message?: string } }

      if (!response.ok) {
        throw new Error(result.error?.message ?? 'Failed to receive answer from knowledge assistant.')
      }

      const assistantMsg: ChatMessage = {
        id: result.data.messageId || `assistant-${crypto.randomUUID()}`,
        ...(result.data.messageId ? { persistedMessageId: result.data.messageId } : {}),
        role: 'assistant',
        content: result.data.answer,
        citations: result.data.citations,
        model: result.data.model,
        grounded: result.data.grounded,
        timestamp: new Date().toISOString(),
        agentHandled: result.data.agentHandled,
        agentPath: result.data.agentPath,
        agentSteps: result.data.agentSteps,
        iterations: result.data.iterations,
        mode: result.data.mode || chatMode,
        ...(result.data.draft_payload ? { draft_payload: result.data.draft_payload } : {}),
        ...(result.data.mcp_approval_payload
          ? { mcp_approval_payload: result.data.mcp_approval_payload }
          : {}),
        ...(result.data.artifact_payload ? { artifact_payload: result.data.artifact_payload } : {}),
      }

      setMessages((prev) => [...prev, assistantMsg])

      // If a new thread was created on the backend, update active state & list
      if (result.data.thread_id && result.data.thread_id !== activeThreadId) {
        const newId = result.data.thread_id
        setActiveThreadId(newId)
        fetchThreads()
      }
    } catch (err: unknown) {
      flushRef.current?.()
      const aborted = controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')
      if (!aborted) {
        const message = toUserFriendlyError(err, 'An unexpected error occurred.')
        setError(message)
        showToast(message, 'error')
      }
      // Drop an assistant bubble that never received any content
      if (streamingAssistantId) {
        const emptyId = streamingAssistantId
        setMessages((prev) =>
          prev.filter(
            (m) =>
              !(m.id === emptyId && !m.content && (aborted ? !(m.agentSteps?.length) : true))
          )
        )
      }
    } finally {
      flushRef.current = null
      if (abortRef.current === controller) abortRef.current = null
      setIsLoading(false)
      inputRef.current?.focus()
    }
  }

  useEffect(() => {
    sendQueryRef.current = handleSendQuery
  })

  // Auto-read completed assistant reply when Voice Mode is active
  useEffect(() => {
    const justFinished = prevLoadingRef.current && !isLoading
    prevLoadingRef.current = isLoading
    if (!justFinished || !voiceMode) return
    const lastMsg = messages[messages.length - 1]
    if (
      lastMsg &&
      lastMsg.role === 'assistant' &&
      lastMsg.content.trim() &&
      lastAutoSpokenIdRef.current !== lastMsg.id
    ) {
      lastAutoSpokenIdRef.current = lastMsg.id
      speak(lastMsg.id, lastMsg.content)
    }
  }, [isLoading, messages, voiceMode, speak])

  const handleFeedback = async (message: ChatMessage, value: 'up' | 'down') => {
    const previous = feedback[message.id]
    const nextValue: 'up' | 'down' | null = previous === value ? null : value
    setFeedback((prev) => ({
      ...prev,
      [message.id]: nextValue ?? undefined,
    }))

    const targetId =
      message.persistedMessageId ?? (!message.id.startsWith('assistant-') ? message.id : undefined)
    if (!targetId || !accessToken) return

    try {
      const res = await fetch(apiUrl(`/api/v1/rag/messages/${targetId}/feedback`), {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ feedback: nextValue }),
      })
      if (!res.ok) {
        throw new Error('Failed to save feedback.')
      }
    } catch {
      setFeedback((prev) => ({
        ...prev,
        [message.id]: previous,
      }))
      showToast('Could not save feedback. Please try again.', 'error')
    }
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault()
    handleSendQuery(inputValue)
  }

  // Filter threads by search term
  const filteredThreads = threads.filter((t) =>
    t.title.toLowerCase().includes(searchThread.toLowerCase().trim())
  )

  const activeThread = threads.find((t) => t.id === activeThreadId)

  // Generic "thinking" bubble only until the streamed assistant message exists
  const showThinking = isLoading && messages[messages.length - 1]?.role !== 'assistant'

  return (
    <AppShell
      currentTab="assistant"
      headerLeftSlot={
        <button
          type="button"
          onClick={() => setSidebarVisible(!isSidebarOpen)}
          className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-slate-700 hover:text-indigo-700 hover:bg-indigo-50 border border-slate-200 rounded-xl transition-colors cursor-pointer shrink-0"
          title={isSidebarOpen ? 'Hide Chat History' : 'Open Chat History'}
          aria-label="Toggle Chat History"
        >
          <PanelLeftOpen className="w-4 h-4 text-indigo-600" />
          <span className="hidden sm:inline">Chats</span>
        </button>
      }
    >
      {/* Main Workspace with Thread Sidebar & Chat Container */}
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:py-3 h-[calc(100dvh-4rem)] max-h-[calc(100dvh-4rem)] w-full flex gap-4 min-h-0 min-w-0 overflow-hidden">
        {/* Left Sidebar: Conversation Threads (smooth slide/collapse on mobile & desktop) */}
        {isSidebarRendered && (
          <div
            className={`fixed inset-0 z-40 flex md:static md:inset-auto md:z-auto transition-opacity duration-200 ease-out ${
              isSidebarOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div
              className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs md:hidden"
              onClick={() => setSidebarVisible(false)}
            />
            <aside
              className={`relative z-10 max-w-[85vw] h-full md:h-auto shrink-0 bg-white md:rounded-xl border-r md:border border-slate-200 shadow-lg md:shadow-2xs flex flex-col overflow-hidden transition-all duration-200 ease-out ${
                isSidebarOpen
                  ? 'w-72 translate-x-0 md:w-72 md:opacity-100'
                  : 'w-72 -translate-x-full md:translate-x-0 md:w-0 md:opacity-0 md:border-0'
              }`}
            >
            {/* Sidebar Header */}
            <div className="p-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleNewChat}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-indigo-600 text-white rounded-lg text-xs font-semibold hover:bg-indigo-700 transition-colors shadow-2xs cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Chat</span>
              </button>
              <button
                type="button"
                onClick={() => setSidebarVisible(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                title="Collapse Sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>

            {/* Thread Search Box */}
            <div className="px-3 pt-3 pb-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchThread}
                  onChange={(e) => setSearchThread(e.target.value)}
                  placeholder="Search chats..."
                  className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:bg-white text-slate-900 transition-colors"
                />
              </div>
            </div>

            {/* Thread List */}
            <div className="flex-1 overflow-y-auto p-2 space-y-1 divide-y-0 text-xs">
              {isLoadingThreads && threads.length === 0 ? (
                <div className="py-8 text-center text-slate-400 flex flex-col items-center justify-center gap-1.5">
                  <Loader2 className="w-5 h-5 animate-spin text-indigo-500" />
                  <span className="text-[11px]">Loading chats...</span>
                </div>
              ) : filteredThreads.length === 0 ? (
                <div className="py-8 px-3 text-center text-slate-400">
                  <MessageSquare className="w-6 h-6 mx-auto mb-1 text-slate-300" />
                  <p className="text-xs font-medium text-slate-600">No chat history</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {searchThread ? 'No matching chats' : 'Start a new conversation to save history'}
                  </p>
                </div>
              ) : (
                filteredThreads.map((thread) => {
                  const isActive = thread.id === activeThreadId
                  const isEditing = editingThreadId === thread.id

                  if (isEditing) {
                    return (
                      <form
                        key={thread.id}
                        onSubmit={(e) => handleSaveRename(thread.id, e)}
                        className="p-1.5 bg-indigo-50/50 rounded-lg border border-indigo-200 flex items-center gap-1"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          className="flex-1 px-2 py-1 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-indigo-500 text-slate-900"
                        />
                        <button
                          type="submit"
                          className="p-1 text-emerald-600 hover:text-emerald-700 cursor-pointer"
                          title="Save"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingThreadId(null)}
                          className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                          title="Cancel"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    )
                  }

                  return (
                    <div
                      key={thread.id}
                      onClick={() => handleSelectThread(thread.id)}
                      className={`group w-full flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-indigo-50/80 text-indigo-900 font-semibold border border-indigo-200/70 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1 pr-1">
                        <MessageSquare
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActive ? 'text-indigo-600' : 'text-slate-400 group-hover:text-slate-600'
                          }`}
                        />
                        <span className="truncate text-xs">{thread.title}</span>
                      </div>

                      {/* Thread Hover Actions */}
                      <div className="flex items-center gap-1 md:opacity-0 md:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setEditingThreadId(thread.id)
                            setEditingTitle(thread.title)
                          }}
                          className="p-1 text-slate-400 hover:text-indigo-600 rounded hover:bg-white transition-colors"
                          title="Rename chat"
                          aria-label="Rename chat"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => handleDeleteThread(thread.id, e)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded hover:bg-white transition-colors"
                          title="Delete chat"
                          aria-label="Delete chat"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </aside>
          </div>
        )}

        {/* Right Main Chat Panel */}
        <main className="flex-1 min-w-0 flex flex-col min-h-0">
          <h1 className="sr-only">
            {activeThread ? activeThread.title : 'Knowledge Assistant'}
          </h1>

          {/* Message Stream Area */}
          <div
            ref={messagesContainerRef}
            role="region"
            aria-label="Conversation messages"
            aria-live="polite"
            aria-busy={isLoading}
            className="flex-1 min-h-0 bg-slate-50 border border-slate-200 rounded-xl shadow-2xs overflow-y-auto overscroll-contain p-3.5 sm:p-5 space-y-5"
          >
            {/* Empty Welcome State (ChatGPT-style clean centered layout) */}
            {messages.length === 0 && (
              <div className="min-h-full flex flex-col justify-between max-w-2xl mx-auto py-3 sm:py-10 px-2 sm:px-4">
                <div className="flex-1 flex flex-col items-center justify-center text-center py-3 sm:py-6">
                  <div className="w-12 h-12 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-2xs mb-4">
                    <Sparkles className="w-6 h-6" />
                  </div>
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                    Hey, {user?.firstName ?? 'there'}. Ready to dive in?
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-500 mt-1.5">
                    Ask anything about company knowledge
                  </p>
                </div>

                {/* Clean Starter Prompts */}
                <div className="w-full space-y-1.5 pt-4">
                  <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block px-2">
                    Suggested Questions
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {STARTER_PROMPTS.map((prompt, idx) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => handleSendQuery(prompt)}
                        className={`${idx >= 3 ? 'hidden sm:flex' : 'flex'} px-3 py-2.5 text-xs sm:text-sm text-left hover:bg-indigo-50/70 rounded-xl text-slate-700 hover:text-indigo-900 transition-colors font-medium items-center gap-2.5 group cursor-pointer border border-transparent hover:border-indigo-100`}
                      >
                        <FileText className="w-4 h-4 text-slate-400 group-hover:text-indigo-600 shrink-0" />
                        <span className="line-clamp-2">{prompt}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Conversation Messages */}
            {messages.map((message, msgIdx) => (
              <div
                key={message.id}
                className={`flex flex-col ${message.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                {message.role === 'user' ? (
                  // User Query Bubble
                  <div className="max-w-2xl bg-indigo-600 text-white rounded-2xl rounded-tr-xs px-4 py-2.5 text-sm shadow-xs font-medium leading-relaxed">
                    {message.content}
                  </div>
                ) : (
                  // Assistant Answer Card
                  <div className="max-w-3xl w-full bg-white border border-slate-200 rounded-2xl rounded-tl-xs p-5 space-y-4 shadow-2xs">
                    {/* Top Meta Bar */}
                    <div className="flex flex-wrap items-center justify-between text-xs pb-3 border-b border-slate-200/80 gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="w-5 h-5 rounded-md bg-indigo-600 text-white flex items-center justify-center">
                          <Sparkles className="w-3 h-3" />
                        </div>
                        <span className="font-semibold text-slate-800">WorkMesh Assistant</span>

                        {/* Agent Routing Badges */}
                        {message.agentHandled === 'knowledge_agent' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200/60">
                            <BookOpen className="w-3 h-3 text-indigo-600" />
                            Routed via Knowledge Agent
                          </span>
                        )}
                        {message.agentHandled === 'office_agent' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200/60">
                            <FileEdit className="w-3 h-3 text-amber-600" />
                            Drafted via Office Agent
                          </span>
                        )}
                        {message.agentHandled === 'supervisor' && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-700 bg-purple-50 px-2 py-0.5 rounded-full border border-purple-200/60">
                            <Bot className="w-3 h-3 text-purple-600" />
                            Handled by Supervisor
                          </span>
                        )}

                        {message.grounded && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200/60">
                            <ShieldCheck className="w-3 h-3 text-emerald-600" />
                            Grounded in Company Knowledge
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {message.agentPath && message.agentPath.length > 1 && (
                          <span
                            className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200"
                            title={`Agent Trajectory: ${message.agentPath.join(' → ')}`}
                          >
                            <Workflow className="w-2.5 h-2.5 text-slate-400" />
                            {message.agentPath.join(' → ')}
                          </span>
                        )}
                        {message.model && (
                          <span className="text-[10px] font-mono text-slate-400 hidden sm:inline">
                            {message.model}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Collapsible Agent Execution Steps Timeline */}
                    {message.agentSteps && message.agentSteps.length > 0 && (
                      <AgentStepsTimeline
                        steps={message.agentSteps}
                        live={isLoading && msgIdx === messages.length - 1}
                      />
                    )}

                    {/* Markdown Formatted Answer Body */}
                    <div className="prose prose-xs sm:prose-sm max-w-none text-slate-800 leading-relaxed font-normal">
                      {isLoading && msgIdx === messages.length - 1 && !message.content && (
                        <p className="text-xs text-slate-400">Working on it…</p>
                      )}
                      <MarkdownMessageBody
                        content={message.content}
                        citations={message.citations}
                        onSelectCitation={setSelectedCitation}
                      />
                    </div>

                    {/* Citations Footer Drawer Links */}
                    {message.citations && message.citations.length > 0 && (
                      <div className="pt-3 border-t border-slate-200/80">
                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-2">
                          Grounded Sources ({message.citations.length})
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {message.citations.map((cite) => (
                            <button
                              key={cite.chunk_id}
                              type="button"
                              onClick={() => setSelectedCitation(cite)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-white hover:bg-indigo-50 border border-slate-200 hover:border-indigo-200 rounded-lg text-slate-700 hover:text-indigo-900 transition-colors shadow-2xs font-medium cursor-pointer"
                            >
                              <span className="w-4 h-4 rounded bg-indigo-100 text-indigo-700 flex items-center justify-center text-[10px] font-bold">
                                #{cite.chunk_index + 1}
                              </span>
                              <span className="max-w-[140px] truncate">{`Chunk #${cite.chunk_index + 1}`}</span>
                              <span className="text-[10px] text-slate-400">
                                {Math.round(cite.similarity_score * 100)}%
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Inline Email Draft Approval Panel */}
                    {message.draft_payload && (
                      <EmailDraftPanel
                        draft={message.draft_payload}
                        accessToken={accessToken ?? ''}
                      />
                    )}

                    {/* Inline MCP Write-Action Approval Panel */}
                    {message.mcp_approval_payload && (
                      <McpApprovalPanel
                        action={message.mcp_approval_payload}
                        accessToken={accessToken ?? ''}
                      />
                    )}

                    {/* Inline Generated File Artifact Download Card */}
                    {message.artifact_payload && (
                      <ArtifactDownloadCard artifact={message.artifact_payload} />
                    )}

                    {/* Action Bar (Copy & Helpful Feedback) */}
                    <div className="flex items-center justify-between pt-2 text-xs text-slate-400">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleCopy(message.id, message.content)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded hover:bg-slate-200/60 hover:text-slate-700 transition-colors cursor-pointer"
                          title="Copy answer to clipboard"
                        >
                          {copiedId === message.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                              <span className="text-emerald-600 font-medium">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            speakingMessageId === message.id
                              ? stopSpeaking()
                              : speak(message.id, message.content)
                          }
                          aria-label={
                            speakingMessageId === message.id
                              ? 'Stop reading aloud'
                              : 'Read answer aloud'
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded transition-colors cursor-pointer ${
                            speakingMessageId === message.id
                              ? 'bg-indigo-100 text-indigo-700 font-medium'
                              : 'hover:bg-slate-200/60 hover:text-slate-700'
                          }`}
                          title={
                            speakingMessageId === message.id ? 'Stop reading' : 'Read answer aloud'
                          }
                        >
                          {speakingMessageId === message.id ? (
                            <>
                              <Square className="w-3 h-3 fill-current" />
                              <span>Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>Listen</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <span className="text-[10px] mr-1">Was this helpful?</span>
                        <button
                          type="button"
                          onClick={() => void handleFeedback(message, 'up')}
                          className={`p-1 rounded hover:bg-slate-200/60 transition-colors cursor-pointer ${
                            feedback[message.id] === 'up'
                              ? 'text-emerald-600 bg-emerald-50'
                              : 'hover:text-slate-700'
                          }`}
                          title="Helpful answer"
                        >
                          <ThumbsUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleFeedback(message, 'down')}
                          className={`p-1 rounded hover:bg-slate-200/60 transition-colors cursor-pointer ${
                            feedback[message.id] === 'down'
                              ? 'text-rose-600 bg-rose-50'
                              : 'hover:text-slate-700'
                          }`}
                          title="Not helpful"
                        >
                          <ThumbsDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* In-Flight Thinking Indicator */}
            {showThinking && (
              <div className="flex flex-col items-start">
                <div className="max-w-md bg-slate-50 border border-slate-200 rounded-2xl rounded-tl-xs p-4 flex items-center gap-3 shadow-2xs">
                  <div className="w-6 h-6 rounded-lg bg-indigo-100 text-indigo-600 flex items-center justify-center">
                    <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-800">
                      Searching company documents & synthesizing answer...
                    </p>
                    <div className="flex items-center gap-1.5">
                      <div className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-bounce" />
                      <div className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-bounce [animation-delay:0.2s]" />
                      <div className="w-1.5 h-1.5 rounded-full bg-indigo-600 animate-bounce [animation-delay:0.4s]" />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Error Banner */}
            {error && (
              <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2.5 shadow-2xs">
                <Info className="w-4 h-4 text-rose-500 shrink-0" />
                <span className="flex-1">{error}</span>
                <button
                  type="button"
                  onClick={() => setError(null)}
                  className="text-rose-500 hover:text-rose-800 font-semibold cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {/* Bottom Chat Query Input Bar with Unified Controls */}
          <form
            onSubmit={handleSubmit}
            className="relative shrink-0 sticky bottom-0 z-10 mt-2 sm:mt-3 bg-white rounded-xl border border-slate-200 p-2 sm:p-2.5 shadow-2xs focus-within:ring-2 focus-within:ring-indigo-500 focus-within:border-transparent transition-all"
          >
            {/* Document Scope & Connectors Picker Popover / Mobile Sheet */}
            {docPickerOpen && (
              <>
                <div
                  className="fixed inset-0 z-20 bg-slate-900/30 sm:bg-transparent"
                  onClick={() => {
                    setDocPickerOpen(false)
                    setPickerTab('main')
                  }}
                />
                <div
                  role="dialog"
                  aria-label="Scope query to documents"
                  className="fixed inset-x-3 bottom-3 sm:inset-x-auto sm:absolute sm:bottom-full sm:left-0 sm:mb-2 sm:w-80 z-30 rounded-2xl bg-white border border-slate-300 shadow-2xl ring-1 ring-slate-900/5 overflow-hidden animate-wm-pop"
                >
                  {pickerTab === 'connectors' ? (
                    <>
                      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setPickerTab('main')}
                          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 hover:text-indigo-700 cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span>Connectors</span>
                        </button>
                        <Link
                          to="/connectors"
                          onClick={() => setDocPickerOpen(false)}
                          className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800"
                        >
                          Manage
                        </Link>
                      </div>
                      <div className="max-h-64 overflow-y-auto p-2 space-y-1">
                        {mcpServers.length === 0 ? (
                          <div className="py-6 px-3 text-center space-y-2">
                            <Plug className="w-5 h-5 text-slate-300 mx-auto" />
                            <p className="text-xs text-slate-500">No active connectors configured.</p>
                            <Link
                              to="/connectors"
                              onClick={() => setDocPickerOpen(false)}
                              className="inline-block text-xs font-semibold text-indigo-600 hover:underline"
                            >
                              Connect in Connectors
                            </Link>
                          </div>
                        ) : (
                          mcpServers.map((srv) => {
                            const isEnabled = enabledMcpIds.includes(srv.id)
                            const toolCount = Array.isArray(srv.discoveredTools)
                              ? srv.discoveredTools.length
                              : 0
                            return (
                              <div
                                key={srv.id}
                                className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-slate-50"
                              >
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-slate-900 truncate">
                                    {srv.name}
                                  </p>
                                  <p className="text-[10px] text-slate-500">
                                    {toolCount} tools
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={isEnabled}
                                  aria-label={`Toggle ${srv.name}`}
                                  onClick={() =>
                                    setEnabledMcpIds((prev) =>
                                      isEnabled
                                        ? prev.filter((id) => id !== srv.id)
                                        : [...prev, srv.id]
                                    )
                                  }
                                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                    isEnabled ? 'bg-indigo-600' : 'bg-slate-200'
                                  }`}
                                >
                                  <span
                                    className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-2xs transition-transform ${
                                      isEnabled ? 'translate-x-4' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200/80 flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-800">Add to chat</span>
                        {selectedDocs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedDocs([])}
                            className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 cursor-pointer"
                          >
                            Clear ({selectedDocs.length})
                          </button>
                        )}
                      </div>

                      {/* Quick Toggles (Connectors & Memory) */}
                      <div className="p-1.5 border-b border-slate-100 space-y-0.5">
                        <button
                          type="button"
                          onClick={() => setPickerTab('connectors')}
                          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                        >
                          <span className="inline-flex items-center gap-2 font-semibold">
                            <Plug className="w-3.5 h-3.5 text-indigo-500" />
                            <span>Connectors</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
                            {mcpServers.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold text-[10px]">
                                {enabledMcpIds.length}/{mcpServers.length}
                              </span>
                            )}
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                          </span>
                        </button>

                        {!isDemoWorkspace && (
                          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs text-slate-700">
                            <span className="inline-flex items-center gap-2 font-semibold">
                              <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                              <span>Memory</span>
                            </span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={memoryToggle}
                              aria-label="Toggle memory"
                              onClick={() => {
                                const nextVal = !memoryToggle
                                setMemoryToggle(nextVal)
                                try {
                                  window.localStorage?.setItem(
                                    'workmesh_memory_enabled',
                                    String(nextVal)
                                  )
                                } catch {
                                  // ignore storage errors
                                }
                              }}
                              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                                memoryToggle ? 'bg-indigo-600' : 'bg-slate-200'
                              }`}
                            >
                              <span
                                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-2xs transition-transform ${
                                  memoryToggle ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="p-2 border-b border-slate-100">
                        <input
                          type="text"
                          value={docSearch}
                          onChange={(e) => setDocSearch(e.target.value)}
                          placeholder="Filter company documents..."
                          className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900"
                        />
                      </div>
                      <div className="max-h-48 overflow-y-auto p-1.5 space-y-0.5">
                        {isLoadingDocs ? (
                          <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
                            <Loader2 className="w-4 h-4 animate-spin text-indigo-500" />
                            Loading documents...
                          </div>
                        ) : availableDocs.filter((d) =>
                            `${d.title} ${d.fileName}`.toLowerCase().includes(docSearch.toLowerCase().trim())
                          ).length === 0 ? (
                          <p className="py-5 text-center text-xs text-slate-400">
                            No ready documents found.
                          </p>
                        ) : (
                          availableDocs
                            .filter((d) =>
                              `${d.title} ${d.fileName}`
                                .toLowerCase()
                                .includes(docSearch.toLowerCase().trim())
                            )
                            .map((doc) => {
                              const isSelected = selectedDocs.some((s) => s.id === doc.id)
                              return (
                                <button
                                  key={doc.id}
                                  type="button"
                                  role="checkbox"
                                  aria-checked={isSelected}
                                  onClick={() => {
                                    setSelectedDocs((prev) =>
                                      isSelected
                                        ? prev.filter((s) => s.id !== doc.id)
                                        : [...prev, doc]
                                    )
                                  }}
                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                                    isSelected
                                      ? 'bg-indigo-50 text-indigo-900 font-semibold'
                                      : 'text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span
                                      className={`w-4 h-4 rounded border shrink-0 flex items-center justify-center transition-colors ${
                                        isSelected
                                          ? 'bg-indigo-600 border-indigo-600'
                                          : 'bg-white border-slate-300'
                                      }`}
                                    >
                                      {isSelected && <Check className="w-3 h-3 text-white" />}
                                    </span>
                                    <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                    <span className="truncate">{doc.title || doc.fileName}</span>
                                  </div>
                                </button>
                              )
                            })
                        )}
                      </div>
                      {!isDemoWorkspace && (
                        <div className="p-2 border-t border-slate-100 bg-slate-50/70">
                          <button
                            type="button"
                            onClick={() => {
                              setDocPickerOpen(false)
                              setPickerTab('main')
                              setUploadModalOpen(true)
                            }}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-300 text-xs font-semibold text-indigo-700 transition-colors cursor-pointer"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>Upload new file</span>
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </>
            )}

            {/* 1. Selected Document Scope Chips */}
            {selectedDocs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-1 pb-2">
                {selectedDocs.map((doc) => (
                  <span
                    key={doc.id}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-[11px] font-semibold text-indigo-800 max-w-[200px]"
                  >
                    <FileText className="w-3 h-3 text-indigo-600 shrink-0" />
                    <span className="truncate">{doc.title || doc.fileName}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedDocs((prev) => prev.filter((d) => d.id !== doc.id))
                      }
                      aria-label={`Remove ${doc.title || doc.fileName} from scope`}
                      className="text-indigo-500 hover:text-indigo-900 cursor-pointer shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {/* 2. Full-Width Textarea */}
            <textarea
              ref={inputRef}
              rows={1}
              value={inputValue}
              onChange={(e) => {
                setInputValue(e.target.value)
                e.target.style.height = 'auto'
                e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (inputValue.trim() && !isLoading) {
                    handleSendQuery(inputValue)
                  }
                }
              }}
              placeholder={
                isListening
                  ? 'Listening to your voice...'
                  : "Ask a question about your company's documents..."
              }
              disabled={isLoading}
              className="w-full resize-none bg-transparent px-2.5 py-1.5 text-xs sm:text-sm border-0 focus:outline-none text-slate-900 placeholder:text-slate-400 disabled:opacity-50 max-h-[140px] leading-relaxed"
            />

            {/* 3. Bottom Toolbar (Left: Attach, Right: Mic + Send) */}
            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={async () => {
                    const nextOpen = !docPickerOpen
                    setDocPickerOpen(nextOpen)
                    if (nextOpen) setPickerTab('main')
                    if (nextOpen && accessToken) {
                      void loadMcpConnectors()
                      setIsLoadingDocs(true)
                      try {
                        const res = await fetch(apiUrl('/api/v1/documents?status=READY'), {
                          headers: { Authorization: `Bearer ${accessToken}` },
                        })
                        if (res.ok) {
                          const body = await res.json()
                          setAvailableDocs(body.data || [])
                        }
                      } catch {
                        // Best-effort fetch
                      } finally {
                        setIsLoadingDocs(false)
                      }
                    }
                  }}
                  aria-expanded={docPickerOpen}
                  aria-label="Scope to documents"
                  className={`relative inline-flex items-center justify-center w-8 h-8 rounded-full border transition-colors cursor-pointer shrink-0 ${
                    selectedDocs.length > 0 || docPickerOpen
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-700'
                      : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                  title="Attach or scope to uploaded documents"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  {selectedDocs.length > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-indigo-600 text-white text-[9px] font-bold flex items-center justify-center">
                      {selectedDocs.length}
                    </span>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {isListening && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-[10px] font-semibold text-rose-700 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse shrink-0" />
                    <span className="hidden sm:inline">Listening...</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => (isListening ? stopListening() : startListening())}
                  disabled={isLoading}
                  aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
                  title={isListening ? 'Stop listening' : 'Speak your question'}
                  className={`inline-flex items-center justify-center w-8 h-8 rounded-full border transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
                    isListening
                      ? 'bg-rose-600 hover:bg-rose-700 border-rose-600 text-white animate-pulse'
                      : 'bg-slate-50 hover:bg-indigo-50 border-slate-200 text-slate-600 hover:text-indigo-700'
                  }`}
                >
                  {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                {isLoading ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-slate-800 hover:bg-slate-900 text-white transition-colors shadow-2xs cursor-pointer shrink-0"
                    aria-label="Stop generating"
                    title="Stop generating"
                  >
                    <span className="w-2.5 h-2.5 rounded-xs bg-white" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!inputValue.trim()}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-40 disabled:hover:bg-indigo-600 transition-colors shadow-2xs cursor-pointer shrink-0"
                    aria-label="Send message"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="hidden sm:flex px-3 pt-1.5 pb-0.5 items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <CornerDownRight className="w-3 h-3 text-slate-300" />
                Press Enter to send query
              </span>
              <span>All queries verified against company documents</span>
            </div>
          </form>
        </main>
      </div>

      {/* Slide-over Source Drawer */}
      <SourceDrawer citation={selectedCitation} onClose={() => setSelectedCitation(null)} />

      {/* Quick Upload Modal inside /assistant */}
      {!isDemoWorkspace && (
        <DocumentUploadModal
          isOpen={uploadModalOpen}
          onClose={() => setUploadModalOpen(false)}
          onSuccess={(newDoc) => {
            const item = { id: newDoc.id, title: newDoc.title, fileName: newDoc.fileName }
            setAvailableDocs((prev) => [item, ...prev])
            setSelectedDocs((prev) => (prev.some((d) => d.id === item.id) ? prev : [...prev, item]))
            showToast(`"${newDoc.title}" uploaded and scoped to this chat.`, 'success')
          }}
        />
      )}
    </AppShell>
  )
}
