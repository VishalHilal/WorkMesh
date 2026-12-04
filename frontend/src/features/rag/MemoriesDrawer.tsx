import { useEffect, useState } from 'react'
import { Brain, Loader2, Trash2, X } from 'lucide-react'
import { apiUrl } from '../../lib/api'

export interface UserMemoryItem {
  id: string
  category: string
  content: string
  createdAt: string
  updatedAt: string
}

interface MemoriesDrawerProps {
  open: boolean
  onClose: () => void
  accessToken: string
}

export function MemoriesDrawer({ open, onClose, accessToken }: MemoriesDrawerProps) {
  const [memories, setMemories] = useState<UserMemoryItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !accessToken) return

    let cancelled = false

    Promise.resolve()
      .then(() => {
        if (cancelled) return null
        setLoading(true)
        setError(null)
        return fetch(apiUrl('/api/v1/memories'), {
          headers: { Authorization: `Bearer ${accessToken}` },
        }).then((r) => r.json())
      })
      .then((json) => {
        if (cancelled || !json) return
        if (json.success) {
          setMemories(json.data ?? [])
        } else {
          setError(json?.error?.message ?? 'Failed to load saved memories.')
        }
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load saved memories.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [open, accessToken])

  if (!open) return null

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
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete memory.')
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Saved Memories"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg max-h-[82vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Brain className="w-4 h-4 text-indigo-600" />
            <h2 className="text-sm font-bold text-slate-900">Saved Memories</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Saved Memories"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          <p className="text-xs text-slate-500">
            Long-term preferences and context remembered across your chat sessions in this workspace.
          </p>

          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
              <span>Loading memories...</span>
            </div>
          ) : memories.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <Brain className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-600">No saved memories yet</p>
              <p className="text-[11px] text-slate-400">
                Try saying &ldquo;Remember I prefer concise bullet points&rdquo; in chat.
              </p>
            </div>
          ) : (
            memories.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/50 p-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <span className="inline-block text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                    {item.category}
                  </span>
                  <p className="text-xs text-slate-800 leading-relaxed">{item.content}</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDelete(item.id)}
                  disabled={deletingId === item.id}
                  aria-label={`Delete memory: ${item.content}`}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
