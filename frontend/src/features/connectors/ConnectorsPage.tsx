import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Loader2, Mail,
  Plug, Plus, RefreshCw, Send, Server, Settings, Trash2, Webhook, Wrench, X,
} from 'lucide-react'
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
interface McpTool { name: string; description?: string; input_schema?: Record<string, unknown> }
interface McpServer {
  id: string
  name: string
  provider: string
  serverUrl: string
  transport: 'streamable_http' | 'sse'
  hasAuthToken: boolean
  discoveredTools: McpTool[]
  isActive: boolean
  lastDiscoveredAt: string | null
  updatedAt: string
}
type Provider = 'github' | 'notion' | 'slack' | 'atlassian' | 'custom'
const PROVIDERS: Array<{ id: Provider; label: string; url: string; description: string }> = [
  { id: 'github', label: 'GitHub', url: 'https://api.githubcopilot.com/mcp/', description: 'Repositories, issues, pull requests and code search' },
  { id: 'notion', label: 'Notion', url: 'https://mcp.notion.com/mcp', description: 'Search and manage workspace pages and databases' },
  { id: 'slack', label: 'Slack', url: 'https://mcp.slack.com/mcp', description: 'Channels, messages, team updates and search' },
  { id: 'atlassian', label: 'Atlassian', url: 'https://mcp.atlassian.com/v1/mcp', description: 'Jira and Confluence workspace tools' },
  { id: 'custom', label: 'Custom MCP', url: '', description: 'Any compatible remote Streamable HTTP or SSE server' },
]
const EMPTY_FORM: { name: string; provider: Provider; serverUrl: string; transport: 'streamable_http' | 'sse'; authToken: string; isActive: boolean; clearAuthToken: boolean } = { name: '', provider: 'custom', serverUrl: '', transport: 'streamable_http', authToken: '', isActive: true, clearAuthToken: false }

const PROVIDER_DOMAINS: Record<string, string> = {
  github: 'github.com',
  notion: 'notion.so',
  slack: 'slack.com',
  atlassian: 'atlassian.com',
}

function ConnectorIcon({ provider, serverUrl, name }: { provider: string; serverUrl?: string; name: string }) {
  const [imgFailed, setImgFailed] = useState(false)
  let domain = PROVIDER_DOMAINS[provider] ?? ''
  if (!domain && serverUrl) {
    try {
      domain = new URL(serverUrl).hostname
    } catch {
      domain = ''
    }
  }

  return (
    <span className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden">
      {domain && !imgFailed ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`}
          alt={`${name} icon`}
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="w-4 h-4 object-contain"
        />
      ) : (
        <Server className="w-4 h-4 text-indigo-600" />
      )}
    </span>
  )
}

export function ConnectorsPage() {
  const { user, accessToken } = useAuth()
  const { showToast } = useToast()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'outbox' | 'webhook'>('outbox')
  const [items, setItems] = useState<OutboxItem[]>([])
  const [loading, setLoading] = useState(Boolean(accessToken))
  const [error, setError] = useState<string | null>(null)
  const [webhookUrl, setWebhookUrl] = useState('')
  const [webhookLabel, setWebhookLabel] = useState('Team Webhook')
  const [savingWebhook, setSavingWebhook] = useState(false)
  const [webhookStatus, setWebhookStatus] = useState<string | null>(null)
  const [hasWebhook, setHasWebhook] = useState(false)
  const [servers, setServers] = useState<McpServer[]>([])
  const [serversLoading, setServersLoading] = useState(false)
  const [oauthProviders, setOauthProviders] = useState<Record<string, boolean>>({})
  const [connectingProvider, setConnectingProvider] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingHasAuthToken, setEditingHasAuthToken] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [savingServer, setSavingServer] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedTools, setExpandedTools] = useState<string[]>([])

  const canManage = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGER'
  const headers = useMemo(() => ({ Authorization: `Bearer ${accessToken ?? ''}` }), [accessToken])

  const loadServers = useCallback(async () => {
    if (!accessToken) return
    setServersLoading(true)
    try {
      const response = await fetch(apiUrl('/api/v1/connectors/mcp'), { headers })
      const body = await response.json()
      if (!response.ok) throw new Error(body?.error?.message ?? 'Unable to load MCP servers.')
      setServers(body.data ?? [])
    } catch (err) {
      setError(toUserFriendlyError(err, 'Failed to load MCP servers.'))
    } finally { setServersLoading(false) }
  }, [accessToken, headers])

  useEffect(() => {
    if (!accessToken) return
    let cancelled = false
    async function load() {
      setLoading(true)
      setError(null)
      try {
        const [outboxRes, connRes, oauthRes] = await Promise.all([
          fetch(apiUrl('/api/v1/agents/email/outbox'), { headers }).then((r) => r.json()).catch(() => null),
          fetch(apiUrl('/api/v1/connectors'), { headers }).then((r) => r.json()).catch(() => null),
          fetch(apiUrl('/api/v1/connectors/oauth/providers'), { headers }).then((r) => r.json()).catch(() => null),
        ])
        if (cancelled) return
        if (outboxRes?.success) setItems(outboxRes.data ?? [])
        if (connRes?.success && connRes.data) {
          setWebhookUrl(connRes.data.webhookUrl)
          setWebhookLabel(connRes.data.label)
          setHasWebhook(true)
        } else setHasWebhook(false)
        if (oauthRes?.success && oauthRes.data) {
          setOauthProviders(oauthRes.data as Record<string, boolean>)
        }
      } catch (err) {
        if (!cancelled) setError(toUserFriendlyError(err, 'Failed to load connectors and outbox.'))
      } finally { if (!cancelled) setLoading(false) }
    }
    void load()
    queueMicrotask(() => { void loadServers() })
    return () => { cancelled = true }
  }, [accessToken, headers, loadServers])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const oauthState = params.get('oauth')
    if (!oauthState) return
    const provider = params.get('provider') ?? 'connector'
    const message = params.get('message')
    params.delete('oauth')
    params.delete('provider')
    params.delete('message')
    const nextSearch = params.toString()
    window.history.replaceState({}, '', `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`)
    queueMicrotask(() => {
      if (oauthState === 'success') {
        showToast(`${provider.toUpperCase()} connected successfully!`, 'success')
        void loadServers()
      } else if (oauthState === 'error') {
        const errMsg = message || `Could not complete ${provider} OAuth connection.`
        setError(errMsg)
        showToast(errMsg, 'error')
      }
    })
  }, [loadServers, showToast])

  const handleSaveWebhook = async (e: FormEvent) => {
    e.preventDefault()
    if (!accessToken || savingWebhook) return
    setSavingWebhook(true); setWebhookStatus(null); setError(null)
    try {
      const res = await fetch(apiUrl('/api/v1/connectors/webhook'), {
        method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ webhookUrl: webhookUrl.trim(), label: webhookLabel.trim() || 'Team Webhook', isActive: true }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to save webhook.')
      setHasWebhook(true); setWebhookStatus('Webhook connected. Approved emails will also dispatch here.')
      showToast('Webhook connected.', 'success')
    } catch (err) {
      const msg = toUserFriendlyError(err, 'Failed to save webhook.')
      setError(msg); showToast(msg, 'error')
    } finally { setSavingWebhook(false) }
  }

  const handleRemoveWebhook = async () => {
    if (!accessToken || savingWebhook) return
    setSavingWebhook(true)
    try {
      const res = await fetch(apiUrl('/api/v1/connectors/webhook'), { method: 'DELETE', headers })
      if (!res.ok) throw new Error('Failed to remove webhook.')
      setWebhookUrl(''); setHasWebhook(false); setWebhookStatus('Webhook disconnected.')
      showToast('Webhook disconnected.', 'info')
    } catch (err) {
      const msg = toUserFriendlyError(err, 'Failed to remove webhook.')
      setError(msg); showToast(msg, 'error')
    } finally { setSavingWebhook(false) }
  }

  const handleProviderClick = async (provider: Provider) => {
    if (!canManage) return
    if (provider === 'custom') {
      openCreate('custom')
      return
    }
    if (!oauthProviders[provider]) {
      openCreate(provider)
      return
    }
    if (!accessToken || connectingProvider) return
    setConnectingProvider(provider)
    setError(null)
    try {
      const res = await fetch(apiUrl(`/api/v1/connectors/oauth/${provider}/start`), { headers })
      const body = await res.json()
      if (!res.ok || !body?.data?.authUrl) {
        throw new Error(body?.error?.message ?? `Unable to start ${provider} OAuth.`)
      }
      window.location.assign(body.data.authUrl as string)
    } catch (err) {
      const msg = toUserFriendlyError(err, `Failed to connect ${provider}.`)
      setError(msg)
      showToast(msg, 'error')
      setConnectingProvider(null)
    }
  }

  const openCreate = (provider: Provider = 'custom') => {
    const preset = PROVIDERS.find((p) => p.id === provider)!
    setEditingId(null)
    setEditingHasAuthToken(false)
    setForm({ ...EMPTY_FORM, provider, name: provider === 'custom' ? '' : preset.label, serverUrl: preset.url })
    setFormOpen(true)
    setError(null)
  }
  const openEdit = (server: McpServer) => {
    setEditingId(server.id)
    setEditingHasAuthToken(server.hasAuthToken)
    setForm({
      name: server.name, provider: (PROVIDERS.some((p) => p.id === server.provider) ? server.provider : 'custom') as Provider,
      serverUrl: server.serverUrl, transport: server.transport, authToken: '', isActive: server.isActive, clearAuthToken: false,
    })
    setFormOpen(true); setError(null)
  }
  const saveServer = async (e: FormEvent) => {
    e.preventDefault()
    if (!accessToken || !canManage || savingServer) return
    setSavingServer(true); setError(null)
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(), provider: form.provider, serverUrl: form.serverUrl.trim(),
        transport: form.transport, isActive: form.isActive,
      }
      if (form.authToken.trim()) payload.authToken = form.authToken.trim()
      else if (form.clearAuthToken) payload.authToken = null
      const res = await fetch(apiUrl(editingId ? `/api/v1/connectors/mcp/${editingId}` : '/api/v1/connectors/mcp'), {
        method: editingId ? 'PATCH' : 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error?.message ?? 'Unable to save MCP server.')
      setFormOpen(false); setForm(EMPTY_FORM); setEditingId(null); setEditingHasAuthToken(false)
      await loadServers()
      showToast(editingId ? 'MCP server updated.' : 'MCP server added.', 'success')
    } catch (err) {
      const msg = toUserFriendlyError(err, 'Failed to save MCP server.')
      setError(msg); showToast(msg, 'error')
    } finally { setSavingServer(false) }
  }
  const discoverTools = async (server: McpServer) => {
    if (!accessToken || !canManage) return
    setBusyId(server.id); setError(null)
    try {
      const res = await fetch(apiUrl(`/api/v1/connectors/mcp/${server.id}/discover`), { method: 'POST', headers })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error?.message ?? 'Tool discovery failed.')
      await loadServers()
      setExpandedTools((prev) => prev.includes(server.id) ? prev : [...prev, server.id])
      showToast(`Discovered ${body.data?.tools?.length ?? 0} MCP tools.`, 'success')
    } catch (err) {
      const msg = toUserFriendlyError(err, 'Unable to discover MCP tools.')
      setError(msg); showToast(msg, 'error')
    } finally { setBusyId(null) }
  }
  const toggleServer = async (server: McpServer) => {
    if (!accessToken || !canManage) return
    setBusyId(server.id)
    try {
      const res = await fetch(apiUrl(`/api/v1/connectors/mcp/${server.id}`), {
        method: 'PATCH', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive: !server.isActive }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body?.error?.message ?? 'Unable to update server status.')
      await loadServers()
      showToast(server.isActive ? 'MCP server disabled.' : 'MCP server enabled.', 'success')
    } catch (err) {
      const msg = toUserFriendlyError(err, 'Unable to update MCP server.')
      setError(msg); showToast(msg, 'error')
    } finally { setBusyId(null) }
  }
  const deleteServer = async (server: McpServer) => {
    if (!accessToken || !canManage || !window.confirm(`Delete ${server.name}? Its tools will no longer be available to the assistant.`)) return
    setBusyId(server.id)
    try {
      const res = await fetch(apiUrl(`/api/v1/connectors/mcp/${server.id}`), { method: 'DELETE', headers })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error?.message ?? 'Unable to delete MCP server.')
      setServers((prev) => prev.filter((item) => item.id !== server.id))
      showToast('MCP server deleted.', 'info')
    } catch (err) {
      const msg = toUserFriendlyError(err, 'Unable to delete MCP server.')
      setError(msg); showToast(msg, 'error')
    } finally { setBusyId(null) }
  }

  return (
    <AppShell currentTab="connectors">
      <div className="max-w-6xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Plug className="w-5 h-5" /></div>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Connectors &amp; Integrations</h1>
              <p className="text-xs sm:text-sm text-slate-500">Connect official accounts or custom remote MCP servers for your AI assistant.</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button type="button" onClick={() => void loadServers()} disabled={serversLoading} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 disabled:opacity-50 cursor-pointer"><RefreshCw className={`w-3.5 h-3.5 ${serversLoading ? 'animate-spin' : ''}`} />Refresh</button>
            <button type="button" onClick={() => setSettingsOpen(true)} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 cursor-pointer"><Settings className="w-3.5 h-3.5 text-slate-500" />Settings</button>
            {canManage && <button type="button" onClick={() => openCreate('custom')} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl cursor-pointer"><Plus className="w-3.5 h-3.5" />Add MCP Server</button>}
          </div>
        </div>

        {error && <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-700 break-words">{error}</div>}

        <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
              {PROVIDERS.map((provider) => {
                const isConnected = provider.id !== 'custom' && servers.some((s) => s.provider === provider.id && s.isActive)
                const usesOAuth = provider.id !== 'custom' && Boolean(oauthProviders[provider.id])
                const isConnecting = connectingProvider === provider.id
                return (
                  <button key={provider.id} type="button" disabled={!canManage || Boolean(connectingProvider)} onClick={() => void handleProviderClick(provider.id)} className="text-left bg-white border border-slate-200 rounded-xl p-3.5 hover:border-indigo-300 hover:shadow-sm transition-all disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer flex flex-col justify-between gap-2.5">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <ConnectorIcon provider={provider.id} serverUrl={provider.url} name={provider.label} />
                          <span className="text-xs font-semibold text-slate-800 truncate">{provider.label}</span>
                        </div>
                        {isConnected ? (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">Connected</span>
                        ) : isConnecting ? (
                          <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
                        ) : usesOAuth ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 shrink-0">Connect <ExternalLink className="w-3 h-3" /></span>
                        ) : (
                          <Plus className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-2 leading-relaxed">{provider.description}</p>
                    </div>
                  </button>
                )
              })}
            </div>
            {!canManage && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">Read-only access: only Admins and Managers can add, edit, discover, enable or remove company MCP servers.</p>}
            {serversLoading ? <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin text-indigo-600" />Loading MCP servers...</div> :
              servers.length === 0 ? <div className="bg-white border border-dashed border-slate-300 rounded-2xl py-12 text-center"><Server className="w-8 h-8 text-slate-300 mx-auto" /><p className="text-sm font-semibold text-slate-700 mt-3">No MCP servers connected</p><p className="text-xs text-slate-500 mt-1">Click a provider above to authorize and discover its live tools for Assistant.</p></div> :
              <div className="space-y-3">
                {servers.map((server) => {
                  const expanded = expandedTools.includes(server.id)
                  const providerLabel = PROVIDERS.find((p) => p.id === server.provider)?.label ?? server.provider
                  return <section key={server.id} className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
                    <div className="p-4 sm:p-5">
                      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2"><ConnectorIcon provider={server.provider} serverUrl={server.serverUrl} name={server.name} /><h3 className="text-sm font-semibold text-slate-900">{server.name}</h3><span className="text-[10px] uppercase tracking-wide font-semibold rounded-full px-2 py-0.5 bg-slate-100 text-slate-600">{providerLabel}</span><span className={`text-[10px] font-semibold rounded-full px-2 py-0.5 ${server.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{server.isActive ? 'Enabled' : 'Disabled'}</span></div>
                          <p className="text-xs text-slate-500 mt-1.5 break-all">{server.serverUrl}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[11px] text-slate-500"><span>{server.transport === 'sse' ? 'SSE' : 'Streamable HTTP'}</span><span>{server.hasAuthToken ? 'Token / OAuth configured' : 'No token'}</span><span>{server.discoveredTools.length} discovered tools</span>{server.lastDiscoveredAt && <span>Discovered {new Date(server.lastDiscoveredAt).toLocaleString()}</span>}</div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" onClick={() => void discoverTools(server)} disabled={!canManage || busyId === server.id} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${busyId === server.id ? 'animate-spin' : ''}`} />Discover Tools</button>
                          {canManage && <><button type="button" onClick={() => openEdit(server)} className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Edit</button><button type="button" onClick={() => void toggleServer(server)} disabled={busyId === server.id} className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">{server.isActive ? 'Disable' : 'Enable'}</button><button type="button" aria-label={`Delete ${server.name}`} onClick={() => void deleteServer(server)} disabled={busyId === server.id} className="p-2 text-rose-600 border border-rose-100 rounded-lg hover:bg-rose-50 disabled:opacity-50"><Trash2 className="w-3.5 h-3.5" /></button></>}
                        </div>
                      </div>
                      <button type="button" onClick={() => setExpandedTools((prev) => expanded ? prev.filter((id) => id !== server.id) : [...prev, server.id])} className="inline-flex items-center gap-1.5 mt-4 text-xs font-semibold text-slate-600 hover:text-indigo-700">{expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}Discovered tools ({server.discoveredTools.length})</button>
                      {expanded && <div className="mt-3 border-t border-slate-100 pt-3 space-y-2">{server.discoveredTools.length ? server.discoveredTools.map((tool) => <div key={tool.name} className="flex items-start gap-2.5 rounded-lg bg-slate-50 px-3 py-2.5"><Wrench className="w-3.5 h-3.5 text-indigo-500 mt-0.5 shrink-0" /><div className="min-w-0"><p className="text-xs font-semibold text-slate-800">{tool.name}</p><p className="text-[11px] text-slate-500 mt-0.5">{tool.description || 'No description provided by the server.'}</p></div></div>) : <p className="text-xs text-slate-500 py-2">No tools discovered yet. Use Discover Tools to fetch the live tool catalog.</p>}</div>}
                    </div>
                  </section>
                })}
              </div>}
            {formOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setFormOpen(false) }}>
              <form onSubmit={saveServer} className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-xl border border-slate-200 p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3"><div><h3 className="text-base font-bold text-slate-900">{editingId ? 'Edit MCP Server' : 'Add Remote MCP Server'}</h3><p className="text-xs text-slate-500 mt-1">Only public HTTPS endpoints are accepted.</p></div><button type="button" onClick={() => setFormOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-700"><X className="w-4 h-4" /></button></div>
                <div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Provider</label><select value={form.provider} disabled={Boolean(editingId)} onChange={(e) => { const p = e.target.value as Provider; const preset = PROVIDERS.find((item) => item.id === p)!; setForm((prev) => ({ ...prev, provider: p, name: p === 'custom' ? prev.name : preset.label, serverUrl: preset.url })) }} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white"><option value="github">GitHub</option><option value="notion">Notion</option><option value="slack">Slack</option><option value="atlassian">Atlassian</option><option value="custom">Custom MCP</option></select></div>
                <div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Display name</label><input required maxLength={80} value={form.name} onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))} placeholder="Engineering GitHub" className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200" /></div>
                <div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Remote server URL</label><input required type="url" value={form.serverUrl} onChange={(e) => setForm((prev) => ({ ...prev, serverUrl: e.target.value }))} placeholder="https://example.com/mcp" className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200" /><p className="text-[11px] text-slate-500 mt-1">The server must support remote MCP over HTTPS. Private, localhost and link-local targets are rejected.</p></div>
                 <div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Transport</label><select value={form.transport} onChange={(e) => setForm((prev) => ({ ...prev, transport: e.target.value as 'streamable_http' | 'sse' }))} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white"><option value="streamable_http">Streamable HTTP</option><option value="sse">Server-Sent Events (SSE)</option></select></div><div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Bearer token / PAT {editingId && form.authToken === '' ? '(leave blank to keep current)' : ''}</label><input type="password" autoComplete="new-password" value={form.authToken} onChange={(e) => setForm((prev) => ({ ...prev, authToken: e.target.value, clearAuthToken: false }))} placeholder={editingId ? '••••••••' : 'Optional token'} className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200" /></div></div>
                 {editingId && editingHasAuthToken && <label className="flex items-center gap-2 text-xs text-rose-700"><input type="checkbox" checked={form.clearAuthToken} onChange={(e) => setForm((prev) => ({ ...prev, clearAuthToken: e.target.checked, authToken: '' }))} className="rounded border-slate-300" />Remove the saved bearer token</label>}
                 <label className="flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.isActive} onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))} className="rounded border-slate-300" />Enable this server for Assistant tool calls</label>
                <div className="flex justify-end gap-2 pt-2"><button type="button" onClick={() => setFormOpen(false)} className="px-3.5 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-xl">Cancel</button><button type="submit" disabled={savingServer} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-60">{savingServer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{editingId ? 'Save changes' : 'Add server'}</button></div>
              </form>
            </div>}
            {settingsOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) setSettingsOpen(false) }}>
              <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl shadow-xl border border-slate-200 p-5 sm:p-6 space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">Connector Settings &amp; Outbox</h3>
                    <p className="text-xs text-slate-500 mt-1">Review approved AI email dispatches and manage workspace webhook automation.</p>
                  </div>
                  <button type="button" onClick={() => setSettingsOpen(false)} aria-label="Close settings" className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"><X className="w-4 h-4" /></button>
                </div>
                <div className="inline-flex rounded-xl bg-slate-100 border border-slate-200 p-1">
                  {([
                    ['outbox', <Mail className="w-3.5 h-3.5" />, `Email Outbox (${items.length})`],
                    ['webhook', <Webhook className="w-3.5 h-3.5" />, 'Webhook Plugin'],
                  ] as const).map(([id, icon, label]) => (
                    <button key={id} type="button" onClick={() => setSettingsTab(id)} className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${settingsTab === id ? 'bg-white text-indigo-700 shadow-2xs' : 'text-slate-600 hover:text-slate-900'}`}>{icon}{label}</button>
                  ))}
                </div>
                {loading ? <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500"><Loader2 className="w-4 h-4 animate-spin text-indigo-600" />Loading settings...</div> : settingsTab === 'outbox' ? (
                  items.length === 0 ? <div className="py-10 text-center space-y-2"><Send className="w-8 h-8 text-slate-300 mx-auto" /><p className="text-sm font-medium text-slate-700">No sent emails yet</p><p className="text-xs text-slate-500 max-w-sm mx-auto">Approved AI-drafted emails are recorded here after dispatch.</p></div> :
                  <div className="space-y-3">{items.map((item) => <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-2"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-semibold text-slate-900">{item.subject}</span><span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"><CheckCircle2 className="w-3 h-3" />{item.status}</span></div><p className="text-xs text-slate-500">To: <span className="font-medium text-slate-700">{item.to}</span> • {new Date(item.updatedAt).toLocaleString()}</p><p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed bg-white rounded-lg border border-slate-200/80 p-3">{item.body}</p></div>)}</div>
                ) : (
                  <form onSubmit={handleSaveWebhook} className="space-y-4">
                    <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">Connect an incoming webhook (Slack, Make, n8n, Zapier, or a custom HTTPS endpoint) so approved AI emails are delivered automatically.</p>
                    {webhookStatus && <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs font-medium text-emerald-800">{webhookStatus}</div>}
                    <div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Connector Label</label><input type="text" value={webhookLabel} onChange={(e) => setWebhookLabel(e.target.value)} disabled={!canManage || savingWebhook} placeholder="Team Webhook" className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white disabled:bg-slate-50" /></div>
                    <div><label className="block text-xs font-semibold text-slate-700 mb-1.5">Webhook Endpoint URL</label><input type="url" required value={webhookUrl} onChange={(e) => setWebhookUrl(e.target.value)} disabled={!canManage || savingWebhook} placeholder="https://hooks.slack.com/services/..." className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 bg-white disabled:bg-slate-50" /></div>
                    {!canManage ? <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">Only Managers or Admins can update workspace webhook connectors.</p> : <div className="flex flex-wrap items-center gap-2.5 pt-2"><button type="submit" disabled={savingWebhook} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl disabled:opacity-60">{savingWebhook && <Loader2 className="w-3.5 h-3.5 animate-spin" />}{hasWebhook ? 'Update Webhook' : 'Save Webhook'}</button>{hasWebhook && <button type="button" onClick={() => void handleRemoveWebhook()} disabled={savingWebhook} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-xl"><Trash2 className="w-3.5 h-3.5" />Disconnect</button>}</div>}
                  </form>
                )}
              </div>
            </div>}
          </div>
      </div>
    </AppShell>
  )
}
