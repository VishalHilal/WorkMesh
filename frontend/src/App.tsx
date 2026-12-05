import { useEffect, useState, type FormEvent } from 'react'
import { BrowserRouter, Routes, Route, Navigate, Link, useNavigate } from 'react-router-dom'
import { AuthProvider, ToastProvider, useAuth } from './context'
import { apiUrl } from './lib/api'
import { ProtectedRoute } from './components/ProtectedRoute'
import { AdminRoute } from './components/AdminRoute'
import { AppShell } from './components/AppShell'
import { LoginPage } from './features/auth/LoginPage'
import { SignupPage } from './features/auth/SignupPage'
import { UserManagementPage } from './features/users/UserManagementPage'
import { DocumentManagementPage } from './features/documents/DocumentManagementPage'
import { KnowledgeAssistantPage } from './features/rag/KnowledgeAssistantPage'
import { ReportsPage } from './features/reports/ReportsPage'
import { AuditLogsPage } from './features/audit/AuditLogsPage'
import { ConnectorsPage } from './features/connectors/ConnectorsPage'
import { SettingsPage } from './features/settings/SettingsPage'
import {
  FileText,
  Sparkles,
  FileBarChart2,
  History,
  ArrowRight,
  Mail,
  Send,
  FolderOpen,
  ThumbsUp,
  ThumbsDown,
} from 'lucide-react'
import type { RagQualityMetrics } from './features/rag/types'
import './App.css'

interface RecentDocItem {
  id: string
  title: string
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | string
  createdAt: string
}

interface PendingDraftItem {
  id: string
  to: string
  subject: string
  createdAt: string
}

interface RecentThreadItem {
  id: string
  title: string
  updatedAt: string
}

interface RecentAuditItem {
  id: string
  action: string
  createdAt: string
}

interface ActivityEntry {
  id: string
  label: string
  subtitle: string
  time: string
  to: string
  icon: typeof Sparkles
  tone: string
}

const AUDIT_LABELS: Record<string, string> = {
  AUTH_LOGIN_SUCCESS: 'Signed in to workspace',
  AUTH_REGISTER: 'Registered new workspace account',
  DOCUMENT_UPLOAD: 'Uploaded knowledge document',
  DOCUMENT_DELETE: 'Removed knowledge document',
  RAG_QUERY: 'Asked AI Knowledge Assistant',
  REPORT_GENERATE: 'Generated executive report',
  EMAIL_DRAFT_APPROVE: 'Approved AI email draft',
  USER_ROLE_CHANGE: 'Updated team member role',
}

function getTimeGreeting(): string {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

const GENERIC_NAMES = new Set(['employee', 'manager', 'admin', 'superadmin'])

function DashboardShell() {
  const { user, accessToken } = useAuth()
  const navigate = useNavigate()
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN'
  const canViewQuality = isAdmin || user?.role === 'MANAGER'
  const rawFirst = user?.firstName?.trim() ?? ''
  const displayName = rawFirst && !GENERIC_NAMES.has(rawFirst.toLowerCase()) ? rawFirst : ''

  const [heroPrompt, setHeroPrompt] = useState('')
  const [recentDocs, setRecentDocs] = useState<RecentDocItem[]>([])
  const [pendingDrafts, setPendingDrafts] = useState<PendingDraftItem[]>([])
  const [recentThreads, setRecentThreads] = useState<RecentThreadItem[]>([])
  const [recentAudits, setRecentAudits] = useState<RecentAuditItem[]>([])
  const [qualityMetrics, setQualityMetrics] = useState<RagQualityMetrics | null>(null)

  useEffect(() => {
    if (!accessToken) return
    let cancelled = false

    const requests: Array<Promise<unknown>> = [
      Promise.resolve(
        fetch(apiUrl('/api/v1/documents?limit=4'), {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
      )
        .then((r) => (r && r.ok ? r.json() : null))
        .catch(() => null),
      Promise.resolve(
        fetch(apiUrl('/api/v1/agents/email/pending'), {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
      )
        .then((r) => (r && r.ok ? r.json() : null))
        .catch(() => null),
      Promise.resolve(
        fetch(apiUrl('/api/v1/rag/threads'), {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
      )
        .then((r) => (r && r.ok ? r.json() : null))
        .catch(() => null),
    ]

    if (isAdmin) {
      requests.push(
        Promise.resolve(
          fetch(apiUrl('/api/v1/audit-logs?page=1&limit=5'), {
            headers: { Authorization: `Bearer ${accessToken}` },
          })
        )
          .then((r) => (r && r.ok ? r.json() : null))
          .catch(() => null)
      )
    } else {
      requests.push(Promise.resolve(null))
    }

    if (canViewQuality) {
      requests.push(
        Promise.resolve(
          fetch(apiUrl('/api/v1/rag/analytics/quality'), {
            headers: { Authorization: `Bearer ${accessToken}` },
          })
        )
          .then((r) => (r && r.ok ? r.json() : null))
          .catch(() => null)
      )
    }

    Promise.all(requests).then(([docsRes, draftsRes, threadsRes, auditsRes, qualityRes]) => {
      if (cancelled) return
      const docsBody = docsRes as { data?: RecentDocItem[] } | null
      const draftsBody = draftsRes as { data?: PendingDraftItem[] } | null
      const threadsBody = threadsRes as { data?: RecentThreadItem[] } | null
      const auditsBody = auditsRes as { data?: RecentAuditItem[] } | null
      const qualityBody = qualityRes as { data?: RagQualityMetrics } | null

      if (docsBody?.data && Array.isArray(docsBody.data)) {
        setRecentDocs(docsBody.data.slice(0, 4))
      }
      if (draftsBody?.data && Array.isArray(draftsBody.data)) {
        setPendingDrafts(draftsBody.data.slice(0, 4))
      }
      if (threadsBody?.data && Array.isArray(threadsBody.data)) {
        setRecentThreads(threadsBody.data.slice(0, 5))
      }
      if (auditsBody?.data && Array.isArray(auditsBody.data)) {
        setRecentAudits(auditsBody.data.slice(0, 5))
      }
      if (qualityBody?.data) {
        setQualityMetrics(qualityBody.data)
      }
    })

    return () => {
      cancelled = true
    }
  }, [accessToken, isAdmin, canViewQuality])

  const handleHeroAsk = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = heroPrompt.trim()
    navigate('/assistant', { state: trimmed ? { initialPrompt: trimmed } : undefined })
  }

  const quickTips = [
    {
      id: 'act_1',
      label: 'Search company policies & handbooks with citations',
      time: 'AI Assistant',
      to: '/assistant',
      icon: Sparkles,
      tone: 'bg-indigo-50 text-indigo-600',
    },
    {
      id: 'act_2',
      label: 'Generate executive PDF & DOCX reports from company docs',
      time: 'Reports',
      to: '/reports',
      icon: FileBarChart2,
      tone: 'bg-violet-50 text-violet-600',
    },
    {
      id: 'act_3',
      label: 'Upload PDF, DOCX, or TXT files to your workspace knowledge base',
      time: 'Documents',
      to: '/documents',
      icon: FileText,
      tone: 'bg-emerald-50 text-emerald-600',
    },
  ]

  return (
    <AppShell currentTab="workspace">
      <main className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-7 flex-1 w-full space-y-6">
        {/* Compact Hero with Direct AI Input */}
        <section
          aria-labelledby="workmesh-heading"
          className="rounded-2xl border border-indigo-100 bg-gradient-to-br from-white via-indigo-50/40 to-violet-50/60 p-4 sm:p-6 shadow-xs"
        >
          <div className="max-w-3xl space-y-4">
            <h1
              id="workmesh-heading"
              className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900"
            >
              {getTimeGreeting()}
              {displayName ? `, ${displayName}` : ''}
            </h1>
            <h2 className="sr-only">Your company workspace, connected.</h2>

            {/* Direct AI Chat-Style Input */}
            <form onSubmit={handleHeroAsk} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={heroPrompt}
                onChange={(e) => setHeroPrompt(e.target.value)}
                placeholder="Ask anything about your company..."
                aria-label="Ask anything about your company"
                className="flex-1 min-w-0 rounded-xl border border-indigo-200/80 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-2xs"
              />
              <button
                type="submit"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-sm font-semibold hover:bg-indigo-700 transition-colors shadow-xs cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>Ask AI Assistant</span>
              </button>
            </form>

            {/* Quick Actions: 2-column on mobile, inline on desktop */}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
              <Link
                to="/documents"
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-white text-slate-700 border border-indigo-200/80 rounded-xl text-xs sm:text-sm font-semibold hover:bg-indigo-50/50 transition-colors shadow-2xs"
              >
                <FolderOpen className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Documents</span>
              </Link>
              <Link
                to="/reports"
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 bg-white text-slate-700 border border-indigo-200/80 rounded-xl text-xs sm:text-sm font-semibold hover:bg-indigo-50/50 transition-colors shadow-2xs"
              >
                <FileBarChart2 className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Generate Report</span>
              </Link>
            </div>
          </div>
        </section>

        {/* 2/3 + 1/3 Workspace Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          {/* Left 2/3: Recent Activity */}
          <section
            aria-labelledby="recent-activity-heading"
            className="lg:col-span-2 bg-white rounded-2xl border border-indigo-100/80 shadow-2xs overflow-hidden"
          >
            <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <History className="w-4 h-4 text-slate-500 shrink-0" />
                <h2 id="recent-activity-heading" className="text-base font-bold text-slate-900 truncate">
                  Recent activity
                </h2>
              </div>
              <Link
                to={isAdmin ? '/admin/audit-logs' : '/assistant'}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-800 shrink-0"
              >
                <span>View all</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <ul className="divide-y divide-slate-100">
              {(() => {
                const activityItems: ActivityEntry[] = []

                if (isAdmin && recentAudits.length > 0) {
                  for (const ev of recentAudits) {
                    activityItems.push({
                      id: `audit-${ev.id}`,
                      label: AUDIT_LABELS[ev.action] ?? ev.action.replace(/_/g, ' '),
                      subtitle: 'Workspace audit event',
                      time: new Date(ev.createdAt).toLocaleDateString(),
                      to: '/admin/audit-logs',
                      icon: History,
                      tone: 'bg-indigo-50 text-indigo-600',
                    })
                  }
                } else {
                  for (const thread of recentThreads) {
                    activityItems.push({
                      id: `thread-${thread.id}`,
                      label: thread.title || 'AI Assistant conversation',
                      subtitle: 'AI Assistant',
                      time: new Date(thread.updatedAt).toLocaleDateString(),
                      to: '/assistant',
                      icon: Sparkles,
                      tone: 'bg-indigo-50 text-indigo-600',
                    })
                  }
                  for (const draft of pendingDrafts) {
                    if (activityItems.length >= 5) break
                    activityItems.push({
                      id: `draft-${draft.id}`,
                      label: `Email draft: ${draft.subject}`,
                      subtitle: `To ${draft.to}`,
                      time: new Date(draft.createdAt).toLocaleDateString(),
                      to: '/assistant',
                      icon: Mail,
                      tone: 'bg-amber-50 text-amber-600',
                    })
                  }
                }

                const itemsToRender =
                  activityItems.length > 0
                    ? activityItems.slice(0, 5)
                    : quickTips.map((t) => ({
                        ...t,
                        subtitle: t.time,
                      }))

                return itemsToRender.map((item) => {
                  const Icon = item.icon
                  return (
                    <li key={item.id}>
                      <Link
                        to={item.to}
                        className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-indigo-50/40 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div
                            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.tone}`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-800 truncate">
                              {item.label}
                            </p>
                            <p className="text-xs text-slate-400 mt-0.5 truncate sm:hidden">
                              {item.subtitle} · {item.time}
                            </p>
                          </div>
                        </div>
                        <span className="hidden sm:inline text-xs text-slate-400 shrink-0">
                          {item.time}
                        </span>
                      </Link>
                    </li>
                  )
                })
              })()}
            </ul>
          </section>

          {/* Right 1/3: Pending Approvals + Recent Documents */}
          <div className="space-y-6">
            {/* Pending Approvals */}
            <section className="bg-white rounded-2xl border border-indigo-100/80 shadow-2xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Mail className="w-4 h-4 text-amber-600" />
                  <h2 className="text-sm font-bold text-slate-900">Pending approvals</h2>
                </div>
                <Link
                  to="/assistant"
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Open chat
                </Link>
              </div>
              {pendingDrafts.length === 0 ? (
                <div className="px-5 py-6 text-center">
                  <p className="text-xs font-medium text-slate-600">No pending email drafts</p>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Draft an email in AI Assistant to review and approve it.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {pendingDrafts.map((draft) => (
                    <li key={draft.id}>
                      <Link
                        to="/assistant"
                        className="block px-5 py-3 hover:bg-amber-50/40 transition-colors"
                      >
                        <p className="text-xs font-semibold text-slate-800 truncate">
                          {draft.subject}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          To: {draft.to}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* Recent Documents */}
            <section className="bg-white rounded-2xl border border-indigo-100/80 shadow-2xs overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-indigo-600" />
                  <h2 className="text-sm font-bold text-slate-900">Recent documents</h2>
                </div>
                <Link
                  to="/documents"
                  className="text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                >
                  Manage
                </Link>
              </div>
              {recentDocs.length === 0 ? (
                <div className="px-5 py-6 text-center">
                  <p className="text-xs font-medium text-slate-600">No documents uploaded yet</p>
                  <Link
                    to="/documents"
                    className="inline-block mt-2 text-xs font-semibold text-indigo-600 hover:text-indigo-800"
                  >
                    Upload first document →
                  </Link>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recentDocs.map((doc) => (
                    <li key={doc.id} className="px-5 py-3 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-800 truncate">
                        {doc.title}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                          doc.status === 'READY'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : doc.status === 'FAILED'
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {doc.status === 'READY' ? 'Indexed' : doc.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* AI Assistant Quality (Admin / Manager) */}
            {canViewQuality && qualityMetrics && (
              <section
                data-testid="admin-quality-metrics-card"
                className="bg-white rounded-2xl border border-indigo-100/80 shadow-2xs overflow-hidden"
              >
                <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-indigo-600" />
                    <h2 className="text-sm font-bold text-slate-900">AI Assistant Quality</h2>
                  </div>
                  <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full">
                    {qualityMetrics.helpfulRate !== null
                      ? `${qualityMetrics.helpfulRate}% helpful`
                      : 'No ratings yet'}
                  </span>
                </div>
                <div className="px-5 py-4 space-y-3">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-slate-50 border border-slate-100 py-2 px-1">
                      <p className="text-sm font-bold text-slate-900">
                        {qualityMetrics.totalAssistantMessages}
                      </p>
                      <p className="text-[10px] text-slate-500">Replies</p>
                    </div>
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 py-2 px-1">
                      <p className="text-sm font-bold text-emerald-700 inline-flex items-center gap-1">
                        <ThumbsUp className="w-3 h-3" />
                        {qualityMetrics.thumbsUp}
                      </p>
                      <p className="text-[10px] text-emerald-700/80">Helpful</p>
                    </div>
                    <div className="rounded-xl bg-rose-50/70 border border-rose-100 py-2 px-1">
                      <p className="text-sm font-bold text-rose-700 inline-flex items-center gap-1">
                        <ThumbsDown className="w-3 h-3" />
                        {qualityMetrics.thumbsDown}
                      </p>
                      <p className="text-[10px] text-rose-700/80">Needs review</p>
                    </div>
                  </div>
                  {qualityMetrics.recentNegative.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-1.5">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                        Recent flagged replies
                      </p>
                      {qualityMetrics.recentNegative.slice(0, 2).map((item) => (
                        <div key={item.id} className="text-[11px] text-slate-600 truncate">
                          <span className="font-semibold text-slate-800">{item.threadTitle}:</span>{' '}
                          {item.contentPreview}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            )}
          </div>
        </div>

        {/* Thin Status Footer */}
        <footer className="pt-2 pb-1 text-center text-[11px] text-slate-400">
          WorkMesh Workspace · All services online
        </footer>
      </main>
    </AppShell>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route
            path="/"
            element={
              <ProtectedRoute>
                <DashboardShell />
              </ProtectedRoute>
            }
          />
          <Route
            path="/documents"
            element={
              <ProtectedRoute>
                <DocumentManagementPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/assistant"
            element={
              <ProtectedRoute>
                <KnowledgeAssistantPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/reports"
            element={
              <ProtectedRoute>
                <ReportsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/connectors"
            element={
              <ProtectedRoute>
                <ConnectorsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/settings"
            element={
              <ProtectedRoute>
                <SettingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/users"
            element={
              <ProtectedRoute>
                <AdminRoute>
                  <UserManagementPage />
                </AdminRoute>
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/audit-logs"
            element={
              <ProtectedRoute>
                <AdminRoute>
                  <AuditLogsPage />
                </AdminRoute>
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
    </ToastProvider>
  )
}
