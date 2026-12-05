import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowRight, ChevronDown, ChevronRight, Loader2, Lock,
  Plug, Plus, RefreshCw, Server, Trash2, Wrench, X,
} from 'lucide-react'
import { useAuth, useToast } from '../../context'
import { AppShell } from '../../components/AppShell'
import { apiUrl } from '../../lib/api'
import { toUserFriendlyError } from '../../lib/errors'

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
  const { user, accessToken, logout } = useAuth()
  const navigate = useNavigate()
  const { showToast } = useToast()
  const [error, setError] = useState<string | null>(null)
  const [servers, setServers] = useState<McpServer[]>([])
  const [serversLoading, setServersLoading] = useState(false)
  const [oauthProviders, setOauthProviders] = useState<Record<string, boolean>>({})
  const [connectingProvider, setConnectingProvider] = useState<string | null>(null)
  const [providerSearch, setProviderSearch] = useState('')
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingHasAuthToken, setEditingHasAuthToken] = useState(false)
  const [form, setForm] = useState(EMPTY_FORM)
  const [savingServer, setSavingServer] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedTools, setExpandedTools] = useState<string[]>([])

  const canManage = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN' || user?.role === 'MANAGER'
  const isDemoWorkspace = Boolean(user?.email?.toLowerCase().endsWith('@workmesh.test'))
  const canEditConnectors = canManage && !isDemoWorkspace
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
      try {
        const oauthRes = await fetch(apiUrl('/api/v1/connectors/oauth/providers'), { headers })
          .then((r) => r.json())
          .catch(() => null)
        if (cancelled) return
        if (oauthRes?.success && oauthRes.data) {
          setOauthProviders(oauthRes.data as Record<string, boolean>)
        }
      } catch {
        // Best-effort OAuth capability check
      }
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
        <div className="flex items-start sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0"><Plug className="w-5 h-5" /></div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-2xl font-bold text-slate-900 truncate">Connectors</h1>
              <p className="text-xs sm:text-sm text-slate-500 line-clamp-2">Connect official accounts or custom remote MCP servers.</p>
            </div>
          </div>
          {canManage && (
            <button
              type="button"
              disabled={!canEditConnectors}
              onClick={() => openCreate('custom')}
              aria-label="Add MCP Server"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="sm:hidden">Add MCP</span>
              <span className="hidden sm:inline">Add MCP Server</span>
            </button>
          )}
        </div>

        {isDemoWorkspace && (
          <div
            data-testid="demo-connectors-banner"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/90 px-4 py-3.5 text-xs text-amber-900"
          >
            <div className="flex items-start sm:items-center gap-2.5">
              <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-relaxed">
                Connectors are view-only in the shared demo workspace so personal accounts are never exposed or modified by other visitors. Create your own workspace to connect GitHub, Slack, Notion, Atlassian, or custom MCP servers.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                logout()
                navigate('/signup')
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 transition-colors cursor-pointer shrink-0"
            >
              <span>Create Your Own Workspace</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {error && <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-xs font-medium text-rose-700 break-words">{error}</div>}

        <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 bg-slate-50/70">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Available Connectors
                </span>
                <input
                  type="search"
                  value={providerSearch}
                  onChange={(e) => setProviderSearch(e.target.value)}
                  placeholder="Search connectors..."
                  className="w-full sm:w-64 px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500 text-slate-900 placeholder:text-slate-400"
                />
              </div>
              <div className={`divide-y divide-slate-100 ${isDemoWorkspace ? 'opacity-50 select-none' : ''}`}>
                {PROVIDERS.filter((p) =>
                  p.id !== 'custom' &&
                  `${p.label} ${p.description}`.toLowerCase().includes(providerSearch.toLowerCase().trim())
                ).map((provider) => {
                  const connectedServer =
                    provider.id !== 'custom'
                      ? servers.find((s) => s.provider === provider.id)
                      : undefined
                  const isConnected = Boolean(connectedServer?.isActive)
                  const isConnecting = connectingProvider === provider.id
                  return (
                    <div
                      key={provider.id}
                      className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <ConnectorIcon provider={provider.id} serverUrl={provider.url} name={provider.label} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900 truncate">
                              {provider.label}
                            </span>
                            {isConnected && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Connected
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 truncate mt-0.5">{provider.description}</p>
                        </div>
                      </div>

                      <div className="shrink-0">
                        {connectedServer ? (
                          <button
                            type="button"
                            disabled={!canEditConnectors || busyId === connectedServer.id}
                            onClick={() => void deleteServer(connectedServer)}
                            aria-label={`Disconnect ${provider.label}`}
                            title={`Disconnect ${provider.label}`}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-3 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {busyId === connectedServer.id ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <>
                                <Trash2 className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Disconnect</span>
                              </>
                            )}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canEditConnectors || Boolean(connectingProvider)}
                            onClick={() => void handleProviderClick(provider.id)}
                            aria-label={provider.id === 'custom' ? 'Add Custom MCP' : `Connect ${provider.label}`}
                            title={provider.id === 'custom' ? 'Add Custom MCP' : `Connect ${provider.label}`}
                            className="inline-flex items-center justify-center w-9 h-9 sm:w-auto sm:px-3.5 rounded-xl text-xs font-semibold text-slate-700 sm:text-white bg-slate-100 hover:bg-slate-200 sm:bg-indigo-600 sm:hover:bg-indigo-700 border border-slate-200 sm:border-transparent transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed gap-1.5"
                          >
                            {isConnecting ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <>
                                <Plus className="w-4 h-4" />
                                <span className="hidden sm:inline">
                                  {provider.id === 'custom' ? 'Add' : 'Connect'}
                                </span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
            {!isDemoWorkspace && !canManage && <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">Read-only access: only Admins and Managers can add, edit, discover, enable or remove company MCP servers.</p>}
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
                          <button type="button" onClick={() => void discoverTools(server)} disabled={!canEditConnectors || busyId === server.id} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-lg disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${busyId === server.id ? 'animate-spin' : ''}`} />Discover Tools</button>
                          {canEditConnectors && <><button type="button" onClick={() => openEdit(server)} className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">Edit</button><button type="button" onClick={() => void toggleServer(server)} disabled={busyId === server.id} className="px-3 py-2 text-xs font-semibold text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50">{server.isActive ? 'Disable' : 'Enable'}</button><button type="button" aria-label={`Delete ${server.name}`} onClick={() => void deleteServer(server)} disabled={busyId === server.id} className="p-2 text-rose-600 border border-rose-100 rounded-lg hover:bg-rose-50 disabled:opacity-50"><Trash2 className="w-3.5 h-3.5" /></button></>}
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
          </div>
      </div>
    </AppShell>
  )
}
