import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Brain, Loader2, Settings, SlidersHorizontal, Trash2, User, X } from 'lucide-react'
import { useAuth, useToast } from '../../context'
import { AppShell } from '../../components/AppShell'
import { apiUrl } from '../../lib/api'
import { toUserFriendlyError } from '../../lib/errors'

const MEMORY_STORAGE_KEY = 'workmesh_memory_enabled'

type SettingsTab = 'personalization' | 'profile' | 'general'

export interface UserMemoryItem {
  id: string
  category: string
  content: string
  createdAt: string
  updatedAt: string
}

export function SettingsPage() {
  const { user, accessToken } = useAuth()
  const { showToast } = useToast()
  const [searchParams, setSearchParams] = useSearchParams()

  const rawTab = searchParams.get('tab')
  const activeTab: SettingsTab =
    rawTab === 'profile' || rawTab === 'general' ? rawTab : 'personalization'

  const setActiveTab = (tab: SettingsTab) => {
    setSearchParams({ tab })
  }

  const [memoryEnabled, setMemoryEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MEMORY_STORAGE_KEY) !== 'false'
    } catch {
      return true
    }
  })
  const [manageOpen, setManageOpen] = useState(false)
  const [memories, setMemories] = useState<UserMemoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    if (!manageOpen || !accessToken) return
    let cancelled = false

    async function loadMemories() {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(apiUrl('/api/v1/memories'), {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        const json = await res.json()
        if (cancelled) return
        if (json.success) {
          setMemories(json.data ?? [])
        } else {
          setError(toUserFriendlyError(json?.error?.message, 'Failed to load saved memories.'))
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setError(toUserFriendlyError(err, 'Failed to load saved memories.'))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadMemories()
    return () => {
      cancelled = true
    }
  }, [manageOpen, accessToken])

  const handleToggleMemory = () => {
    const next = !memoryEnabled
    setMemoryEnabled(next)
    try {
      window.localStorage.setItem(MEMORY_STORAGE_KEY, String(next))
    } catch {
      // Ignore storage errors
    }
    showToast(
      next
        ? 'Memory enabled. WorkMesh will personalize future chats.'
        : 'Memory paused. WorkMesh will not save or use personal memories.',
      'info'
    )
  }

  const handleDelete = async (id: string) => {
    if (!accessToken || deletingId) return
    setDeletingId(id)
    setError(null)
    try {
      const res = await fetch(apiUrl(`/api/v1/memories/${id}`), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (!res.ok) {
        throw new Error('Failed to delete memory.')
      }
      setMemories((prev) => prev.filter((m) => m.id !== id))
      showToast('Memory deleted.', 'success')
    } catch (err: unknown) {
      const msg = toUserFriendlyError(err, 'Failed to delete memory.')
      setError(msg)
      showToast(msg, 'error')
    } finally {
      setDeletingId(null)
    }
  }

  const userInitials =
    user?.firstName && user?.lastName
      ? `${user.firstName[0]}${user.lastName[0]}`.toUpperCase()
      : (user?.firstName?.[0] ?? 'U').toUpperCase()

  return (
    <AppShell currentTab="settings">
      <div className="max-w-3xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
        {/* Section Tabs matching Personalization / Profile / Settings */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            onClick={() => setActiveTab('personalization')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'personalization'
                ? 'bg-indigo-50 text-indigo-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Personalization
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('profile')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'profile'
                ? 'bg-indigo-50 text-indigo-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            Profile
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('general')}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              activeTab === 'general'
                ? 'bg-indigo-50 text-indigo-700'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            Settings
          </button>
        </div>

        {activeTab === 'personalization' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Personalization</h1>
              <p className="text-sm text-slate-500 mt-1">
                Choose what the assistant remembers and how it responds
              </p>
            </div>

            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs px-5 sm:px-6 divide-y divide-slate-200">
              <div className="py-5">
                <h2 className="text-sm font-semibold text-slate-900">WorkMesh memory</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Configure how WorkMesh AI manages memory across your conversations.
                </p>
              </div>

              <div className="py-5 flex items-center justify-between gap-6">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">Enable memory</h3>
                  <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-xl">
                    Let WorkMesh personalize your experience based on your chats, role, and preferences.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={memoryEnabled}
                  aria-label="Enable memory"
                  onClick={handleToggleMemory}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${
                    memoryEnabled ? 'bg-indigo-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition duration-200 ${
                      memoryEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="py-5 flex items-center justify-between gap-6">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-slate-900">Saved memories</h3>
                  <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-xl">
                    View an overview of what WorkMesh has learned about you. Remove any saved memory at any time.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setManageOpen(true)}
                  className="shrink-0 px-4 py-1.5 rounded-full border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Manage
                </button>
              </div>

              <div className="py-4">
                <p className="text-xs text-slate-400">
                  Memories are strictly scoped to your account and tenant workspace, and are never shared across organizations.
                </p>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'profile' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Profile</h1>
              <p className="text-sm text-slate-500 mt-1">
                Your WorkMesh workspace identity and role details
              </p>
            </div>

            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-full bg-indigo-600 text-white flex items-center justify-center font-bold text-base shrink-0">
                  {userInitials}
                </div>
                <div>
                  <p className="text-base font-bold text-slate-900">
                    {user?.firstName} {user?.lastName}
                  </p>
                  <p className="text-xs text-slate-500">{user?.email}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-100 text-xs">
                <div>
                  <span className="text-slate-400 block mb-0.5">Role</span>
                  <span className="font-semibold text-slate-800">{user?.role}</span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-0.5">Workspace ID</span>
                  <span className="font-mono text-[11px] text-slate-700 break-all">
                    {user?.companyId}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block mb-0.5">User ID</span>
                  <span className="font-mono text-[11px] text-slate-700 break-all">{user?.id}</span>
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'general' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Settings</h1>
              <p className="text-sm text-slate-500 mt-1">
                Workspace preferences and keyboard shortcuts
              </p>
            </div>

            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs px-5 sm:px-6 divide-y divide-slate-200">
              <div className="py-5 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Quick Search Shortcut</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Jump to any page or action across WorkMesh.
                  </p>
                </div>
                <kbd className="text-xs font-semibold text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
                  ⌘K / Ctrl+K
                </kbd>
              </div>
              <div className="py-5 flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Memory Personalization</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Currently {memoryEnabled ? 'enabled' : 'paused'} for AI Assistant conversations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('personalization')}
                  className="px-3.5 py-1.5 rounded-full border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Configure
                </button>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Manage Saved Memories Modal */}
      {manageOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-slate-900/35 backdrop-blur-xs"
          onClick={() => setManageOpen(false)}
        >
          <div
            role="dialog"
            aria-label="Manage Saved Memories"
            className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden flex flex-col max-h-[80vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Brain className="w-4 h-4 text-indigo-600" />
                <h2 className="text-sm font-bold text-slate-900">Saved memories</h2>
              </div>
              <button
                type="button"
                onClick={() => setManageOpen(false)}
                aria-label="Close saved memories"
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3">
              {error && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-700 break-words">
                  {error}
                </div>
              )}

              {loading ? (
                <div className="py-10 flex items-center justify-center gap-2 text-sm text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                  Loading saved memories...
                </div>
              ) : memories.length === 0 ? (
                <div className="py-10 text-center space-y-2 border border-dashed border-slate-200 rounded-xl">
                  <Brain className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-sm font-medium text-slate-700">No saved memories yet</p>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    As you chat with WorkMesh, helpful preferences and context will appear here.
                  </p>
                </div>
              ) : (
                memories.map((memory) => (
                  <div
                    key={memory.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                          {memory.category}
                        </span>
                        <span className="text-[11px] text-slate-400">
                          {new Date(memory.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-slate-800 leading-relaxed break-words">
                        {memory.content}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(memory.id)}
                      disabled={deletingId === memory.id}
                      aria-label={`Delete memory: ${memory.content}`}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {deletingId === memory.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  )
}
