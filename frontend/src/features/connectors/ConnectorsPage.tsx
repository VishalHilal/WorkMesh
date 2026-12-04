import { useEffect, useState, type FormEvent } from 'react'
import { CheckCircle2, Loader2, Mail, Plug, Send, Trash2, Webhook } from 'lucide-react'
import { useAuth, useToast } from '../../context'
import { AppShell } from '../../components/AppShell'
import { apiUrl } from '../../lib/api'
import { toUserFriendlyError } from '../../lib/errors'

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

export function ConnectorsPage() {
  const { user, accessToken } = useAuth()
  const { showToast } = useToast()

  const [tab, setTab] = useState<'outbox' | 'webhook'>('outbox')
  const [items, setItems] = useState<OutboxItem[]>([])
  const [loading, setLoading] = useState(Boolean(accessToken))
  const [error, setError] = useState<string | null>(null)

  const [webhookUrl, setWebhookUrl] = useState('')
  const [webhookLabel, setWebhookLabel] = useState('Team Webhook')
  const [savingWebhook, setSavingWebhook] = useState(false)
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null)
  const [hasWebhook, setHasWebhook] = useState(false)

  const canManageWebhook =
    user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGER'

  useEffect(() => {
    if (!accessToken) return
    let cancelled = false

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const [outboxRes, connRes] = await Promise.all([
          fetch(apiUrl('/api/v1/agents/email/outbox'), {
            headers: { Authorization: `Bearer ${accessToken}` },
          }).then((r) => r.json()),
          fetch(apiUrl('/api/v1/connectors'), {
            headers: { Authorization: `Bearer ${accessToken}` },
          }).then((r) => r.json()),
        ])

        if (cancelled) return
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
      } catch (err: unknown) {
        if (!cancelled) {
          const msg = toUserFriendlyError(err, 'Failed to load connectors and outbox.')
          setError(msg)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [accessToken])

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
      const msg = 'Webhook connected. Approved emails will also dispatch here.'
      setWebhookStatus(msg)
      showToast(msg, 'success')
    } catch (err: unknown) {
      const msg = toUserFriendlyError(err, 'Failed to save webhook.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setSavingWebhook(false)
    }
  }

  const handleRemoveWebhook = async () => {
    if (!accessToken || savingWebhook) return
    setSavingWebhook(true)
    setError(null)
    try {
      const res = await fetch(apiUrl('/api/v1/connectors/webhook'), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!res.ok) {
        throw new Error('Failed to remove webhook.')
      }
      setWebhookUrl('')
      setHasWebhook(false)
      setWebhookStatus('Webhook disconnected.')
      showToast('Webhook disconnected.', 'info')
    } catch (err: unknown) {
      const msg = toUserFriendlyError(err, 'Failed to remove webhook.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setSavingWebhook(false)
    }
  }

  return (
    <AppShell currentTab="connectors">
      <div className="max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
              <Plug className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Connectors &amp; Outbox</h1>
              <p className="text-xs sm:text-sm text-slate-500">
                Inspect approved AI email dispatches and configure workspace webhook plugins.
              </p>
            </div>
          </div>

          <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1 shadow-2xs self-start">
            <button
              type="button"
              onClick={() => setTab('outbox')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === 'outbox'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              Email Outbox ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('webhook')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === 'webhook'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Webhook className="w-3.5 h-3.5" />
              Webhook Plugin
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-700 break-words">
            {error}
          </div>
        )}

        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 sm:p-6">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
              Loading workspace connectors...
            </div>
          ) : tab === 'outbox' ? (
            items.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <Send className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">No sent emails yet</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  When you approve an AI-drafted email in the Knowledge Assistant, it is recorded here and dispatched to any active webhook.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900">{item.subject}</span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                        <CheckCircle2 className="w-3 h-3" />
                        {item.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      To: <span className="font-medium text-slate-700">{item.to}</span> •{' '}
                      {new Date(item.updatedAt).toLocaleString()}
                    </p>
                    <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed bg-white rounded-lg border border-slate-200/80 p-3">
                      {item.body}
                    </p>
                  </div>
                ))}
              </div>
            )
          ) : (
            <form onSubmit={handleSaveWebhook} className="max-w-xl space-y-4">
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                Connect an incoming webhook (Slack, Make, n8n, Zapier, or a custom HTTPS endpoint) so approved AI emails are delivered automatically.
              </p>

              {webhookStatus && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                  {webhookStatus}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Connector Label
                </label>
                <input
                  type="text"
                  value={webhookLabel}
                  onChange={(e) => setWebhookLabel(e.target.value)}
                  disabled={!canManageWebhook || savingWebhook}
                  placeholder="Team Webhook"
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-50"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Webhook Endpoint URL
                </label>
                <input
                  type="url"
                  required
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  disabled={!canManageWebhook || savingWebhook}
                  placeholder="https://hooks.slack.com/services/..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-50"
                />
              </div>

              {!canManageWebhook ? (
                <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                  Only Managers or Admins can update workspace webhook connectors.
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-2.5 pt-2">
                  <button
                    type="submit"
                    disabled={savingWebhook}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {savingWebhook && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {hasWebhook ? 'Update Webhook' : 'Save Webhook'}
                  </button>
                  {hasWebhook && (
                    <button
                      type="button"
                      onClick={handleRemoveWebhook}
                      disabled={savingWebhook}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                  )}
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </AppShell>
  )
}
