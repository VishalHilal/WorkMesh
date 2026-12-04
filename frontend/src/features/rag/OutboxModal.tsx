import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Loader2, Mail, Send, Trash2, Webhook, X } from 'lucide-react'
import { apiUrl } from '../../lib/api'

interface OutboxItem {
  id: string
  approvalToken: string
  to: string
  subject: string
  body: string
  cc: string[]
  status: string
  updatedAt: string
}

interface WebhookConfig {
  id: string
  label: string
  webhookUrl: string
  isActive: boolean
}

interface OutboxModalProps {
  open: boolean
  onClose: () => void
  accessToken: string
  userRole?: string
}

export function OutboxModal({ open, onClose, accessToken, userRole }: OutboxModalProps) {
  const [tab, setTab] = useState<'outbox' | 'webhook'>('outbox')
  const [items, setItems] = useState<OutboxItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [webhookUrl, setWebhookUrl] = useState('')
  const [webhookLabel, setWebhookLabel] = useState('Team Webhook')
  const [savingWebhook, setSavingWebhook] = useState(false)
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null)
  const [hasWebhook, setHasWebhook] = useState(false)

  const canManageWebhook =
    userRole === 'ADMIN' || userRole === 'SUPER_ADMIN' || userRole === 'MANAGER'

  useEffect(() => {
    if (!open || !accessToken) return

    let cancelled = false

    Promise.resolve()
      .then(() => {
        if (cancelled) return null
        setLoading(true)
        setError(null)
        return Promise.all([
          fetch(apiUrl('/api/v1/agents/email/outbox'), {
            headers: { Authorization: `Bearer ${accessToken}` },
          }).then((r) => r.json()),
          fetch(apiUrl('/api/v1/connectors'), {
            headers: { Authorization: `Bearer ${accessToken}` },
          }).then((r) => r.json()),
        ])
      })
      .then((results) => {
        if (cancelled || !results) return
        const [outboxRes, connRes] = results
        if (outboxRes?.success) {
          setItems(outboxRes.data ?? [])
        }
        if (connRes?.success && connRes.data) {
          const cfg = connRes.data as WebhookConfig
          setWebhookUrl(cfg.webhookUrl)
          setWebhookLabel(cfg.label)
          setHasWebhook(true)
        } else {
          setHasWebhook(false)
        }
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load workspace outbox.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [open, accessToken])

  if (!open) return null

  const handleSaveWebhook = async (e: FormEvent) => {
    e.preventDefault()
    if (!accessToken || savingWebhook) return
    setSavingWebhook(true)
    setWebhookStatus(null)
    setError(null)

    try {
      const res = await fetch(apiUrl('/api/v1/connectors/webhook'), {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          webhookUrl: webhookUrl.trim(),
          label: webhookLabel.trim() || 'Team Webhook',
          isActive: true,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        throw new Error(json?.error?.message ?? 'Failed to save webhook.')
      }
      setHasWebhook(true)
      setWebhookStatus('Webhook connected. Approved emails will also dispatch here.')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save webhook.')
    } finally {
      setSavingWebhook(false)
    }
  }

  const handleRemoveWebhook = async () => {
    if (!accessToken || savingWebhook) return
    setSavingWebhook(true)
    setError(null)
    try {
      await fetch(apiUrl('/api/v1/connectors/webhook'), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      setWebhookUrl('')
      setHasWebhook(false)
      setWebhookStatus('Webhook disconnected.')
    } catch {
      setError('Failed to remove webhook.')
    } finally {
      setSavingWebhook(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Outbox and Connectors"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs"
    >
      <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-bold text-slate-900">Workspace Outbox &amp; Webhook</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Outbox"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 border-b border-slate-100 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('outbox')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-t-lg border-b-2 transition-colors cursor-pointer ${
              tab === 'outbox'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            Sent Outbox ({items.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('webhook')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-t-lg border-b-2 transition-colors cursor-pointer ${
              tab === 'webhook'
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Webhook className="w-3.5 h-3.5" />
            <span>Webhook Connector</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
              <span>Loading outbox...</span>
            </div>
          ) : tab === 'outbox' ? (
            items.length === 0 ? (
              <div className="py-10 text-center space-y-1">
                <Mail className="w-7 h-7 text-slate-300 mx-auto" />
                <p className="text-xs font-semibold text-slate-600">No approved emails yet</p>
                <p className="text-[11px] text-slate-400">
                  Draft an email in chat and click Approve to see it delivered here.
                </p>
              </div>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">{item.subject}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      <CheckCircle2 className="w-3 h-3" />
                      DELIVERED
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-700">To:</span> {item.to}
                  </p>
                  <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed pt-1 border-t border-slate-200/70">
                    {item.body}
                  </p>
                </div>
              ))
            )
          ) : (
            <form onSubmit={handleSaveWebhook} className="space-y-4">
              <p className="text-xs text-slate-500 leading-relaxed">
                Optionally connect a Slack, Discord, or HTTP <code className="text-indigo-600">https://</code> webhook URL. Approved emails will also dispatch to this endpoint—no OAuth login required.
              </p>

              {webhookStatus && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
                  {webhookStatus}
                </div>
              )}

              <div>
                <label htmlFor="webhook-label" className="block text-xs font-semibold text-slate-700 mb-1">
                  Connector Label
                </label>
                <input
                  id="webhook-label"
                  type="text"
                  value={webhookLabel}
                  onChange={(e) => setWebhookLabel(e.target.value)}
                  disabled={!canManageWebhook}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
                  placeholder="Engineering Slack"
                />
              </div>

              <div>
                <label htmlFor="webhook-url" className="block text-xs font-semibold text-slate-700 mb-1">
                  Webhook URL
                </label>
                <input
                  id="webhook-url"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  disabled={!canManageWebhook}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 disabled:bg-slate-50"
                  placeholder="https://discord.com/api/webhooks/..."
                  required
                />
              </div>

              {canManageWebhook ? (
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={savingWebhook}
                    className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingWebhook ? 'Saving...' : 'Save Webhook'}
                  </button>
                  {hasWebhook && (
                    <button
                      type="button"
                      onClick={handleRemoveWebhook}
                      disabled={savingWebhook}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  Only Workspace Admins or Managers can configure outbound webhooks.
                </p>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
