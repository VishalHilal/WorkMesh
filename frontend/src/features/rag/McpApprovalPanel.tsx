import { useState } from 'react'
import { AlertCircle, CheckCircle, Loader2, ShieldAlert, XCircle } from 'lucide-react'
import { approveMcpAction, rejectMcpAction } from '../../services/api'
import type { McpApprovalPayload } from './types'

interface McpApprovalPanelProps {
  action: McpApprovalPayload
  accessToken: string
}

type PanelStatus = 'pending' | 'approved' | 'rejected'

function formatFieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function isMultilineKey(key: string, value: string): boolean {
  const lower = key.toLowerCase()
  return (
    lower.includes('body') ||
    lower.includes('description') ||
    lower.includes('content') ||
    lower.includes('message') ||
    lower.includes('text') ||
    value.includes('\n') ||
    value.length > 80
  )
}

export function McpApprovalPanel({ action, accessToken }: McpApprovalPanelProps) {
  const [status, setStatus] = useState<PanelStatus>('pending')
  const [inFlight, setInFlight] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [executionSummary, setExecutionSummary] = useState<string | null>(null)

  const [editableArgs, setEditableArgs] = useState<Record<string, unknown>>(() => ({
    ...(action.arguments ?? {}),
  }))
  const [jsonTextOverrides, setJsonTextOverrides] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    for (const [k, v] of Object.entries(action.arguments ?? {})) {
      if (v !== null && typeof v === 'object') {
        initial[k] = JSON.stringify(v, null, 2)
      }
    }
    return initial
  })

  const handleApprove = async () => {
    if (inFlight) return
    setError(null)

    const finalArguments: Record<string, unknown> = { ...editableArgs }
    for (const [key, rawJson] of Object.entries(jsonTextOverrides)) {
      try {
        finalArguments[key] = JSON.parse(rawJson)
      } catch {
        setError(`Parameter "${formatFieldLabel(key)}" contains invalid JSON.`)
        return
      }
    }

    setInFlight('approve')
    try {
      const result = await approveMcpAction(action.approval_token, finalArguments, accessToken)
      setExecutionSummary(result.summary || result.result_text || 'Action executed successfully.')
      setStatus('approved')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to execute MCP action.')
    } finally {
      setInFlight(null)
    }
  }

  const handleReject = async () => {
    if (inFlight) return
    setError(null)
    setInFlight('reject')
    try {
      await rejectMcpAction(action.approval_token, accessToken)
      setStatus('rejected')
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to reject MCP action.')
    } finally {
      setInFlight(null)
    }
  }

  if (status === 'rejected') {
    return (
      <div
        role="status"
        data-testid="mcp-approval-rejected"
        className="mt-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-100/80 px-3.5 py-2.5 text-xs text-slate-600"
      >
        <XCircle className="w-4 h-4 text-slate-400 shrink-0" />
        <span>
          Action <code className="font-mono font-semibold">{action.tool_name}</code> on{' '}
          <span className="font-medium">{action.server_name}</span> rejected and not executed.
        </span>
      </div>
    )
  }

  if (status === 'approved') {
    return (
      <div
        role="status"
        data-testid="mcp-approval-approved"
        className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/90 px-4 py-3 text-xs text-emerald-900 space-y-2"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Executed <code className="font-mono">{action.tool_name}</code> on {action.server_name}
            </span>
          </div>
          <span className="inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 border border-emerald-200">
            Approved &amp; Executed
          </span>
        </div>
        {executionSummary && (
          <div className="rounded-lg bg-white/80 border border-emerald-200/70 p-2.5 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
            {executionSummary}
          </div>
        )}
      </div>
    )
  }

  const argEntries = Object.entries(editableArgs)

  return (
    <div
      data-testid="mcp-approval-panel"
      className="mt-3 rounded-xl border border-amber-200/80 bg-white p-4 shadow-2xs space-y-3"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="w-6 h-6 rounded-lg bg-amber-50 border border-amber-200/70 text-amber-600 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-xs font-bold text-slate-900">
              {action.server_name} — <code className="font-mono">{action.tool_name}</code>
            </div>
            {action.tool_description && (
              <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                {action.tool_description}
              </p>
            )}
          </div>
        </div>
        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
          Approval Required
        </span>
      </div>

      {/* Editable Parameter Fields */}
      {argEntries.length > 0 ? (
        <div className="space-y-2.5">
          {argEntries.map(([key, value]) => {
            const label = formatFieldLabel(key)
            const inputId = `mcp-arg-${action.approval_token}-${key}`

            if (typeof value === 'boolean') {
              return (
                <label
                  key={key}
                  htmlFor={inputId}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                >
                  <span className="font-semibold text-slate-700">{label}</span>
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={Boolean(editableArgs[key])}
                    onChange={(e) =>
                      setEditableArgs((prev) => ({ ...prev, [key]: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </label>
              )
            }

            if (key in jsonTextOverrides) {
              return (
                <div key={key} className="space-y-1">
                  <label htmlFor={inputId} className="block text-[11px] font-semibold text-slate-600">
                    {label}
                  </label>
                  <textarea
                    id={inputId}
                    rows={3}
                    value={jsonTextOverrides[key]}
                    onChange={(e) =>
                      setJsonTextOverrides((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 focus:border-indigo-400 focus:bg-white focus:outline-none"
                  />
                </div>
              )
            }

            if (typeof value === 'number') {
              return (
                <div key={key} className="space-y-1">
                  <label htmlFor={inputId} className="block text-[11px] font-semibold text-slate-600">
                    {label}
                  </label>
                  <input
                    id={inputId}
                    type="number"
                    value={String(editableArgs[key] ?? '')}
                    onChange={(e) =>
                      setEditableArgs((prev) => ({
                        ...prev,
                        [key]: e.target.value === '' ? '' : Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-400 focus:bg-white focus:outline-none"
                  />
                </div>
              )
            }

            const strVal = String(editableArgs[key] ?? '')
            if (isMultilineKey(key, strVal)) {
              return (
                <div key={key} className="space-y-1">
                  <label htmlFor={inputId} className="block text-[11px] font-semibold text-slate-600">
                    {label}
                  </label>
                  <textarea
                    id={inputId}
                    rows={3}
                    value={strVal}
                    onChange={(e) =>
                      setEditableArgs((prev) => ({ ...prev, [key]: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-indigo-400 focus:bg-white focus:outline-none leading-relaxed"
                  />
                </div>
              )
            }

            return (
              <div key={key} className="space-y-1">
                <label htmlFor={inputId} className="block text-[11px] font-semibold text-slate-600">
                  {label}
                </label>
                <input
                  id={inputId}
                  type="text"
                  value={strVal}
                  onChange={(e) =>
                    setEditableArgs((prev) => ({ ...prev, [key]: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-400 focus:bg-white focus:outline-none"
                />
              </div>
            )
          })}
        </div>
      ) : (
        <p className="text-xs text-slate-500 italic">No arguments required for this action.</p>
      )}

      {/* Error Banner with Retry */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={handleApprove}
            className="font-semibold underline hover:text-rose-900 cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={handleReject}
          disabled={inFlight !== null}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          {inFlight === 'reject' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <XCircle className="w-3.5 h-3.5" />
          )}
          <span>Reject</span>
        </button>

        <button
          type="button"
          onClick={handleApprove}
          disabled={inFlight !== null}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer shadow-2xs"
        >
          {inFlight === 'approve' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <CheckCircle className="w-3.5 h-3.5" />
          )}
          <span>Approve &amp; Execute</span>
        </button>
      </div>
    </div>
  )
}
