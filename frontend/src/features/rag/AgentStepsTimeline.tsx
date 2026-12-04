import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Info,
  Loader2,
  ShieldAlert,
} from 'lucide-react'
import type { AgentStep } from './types'
import { getAgentMeta } from './agentMeta'

interface AgentStepsTimelineProps {
  steps: AgentStep[]
  /** True while this message is still streaming */
  live?: boolean
}

function StepStatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'running':
      return <Loader2 className="w-3.5 h-3.5 text-indigo-600 animate-spin shrink-0" />
    case 'passed':
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
    case 'pending':
      return <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
    case 'redacted':
      return <ShieldAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
    case 'blocked':
    case 'error':
      return <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
    default:
      return <Info className="w-3.5 h-3.5 text-slate-400 shrink-0" />
  }
}

export function AgentStepsTimeline({ steps, live = false }: AgentStepsTimelineProps) {
  const [override, setOverride] = useState<{ live: boolean; value: boolean } | null>(null)
  const [elapsed, setElapsed] = useState(0)

  // Open while streaming, collapse when done; a manual toggle wins until `live` changes
  const expanded = override && override.live === live ? override.value : live

  // Small elapsed-time counter while the agent is working
  useEffect(() => {
    if (!live) return
    const started = Date.now()
    const timer = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000)
    return () => {
      clearInterval(timer)
      setElapsed(0)
    }
  }, [live])

  if (steps.length === 0) return null

  const running = [...steps].reverse().find((s) => s.status === 'running')
  const headerMeta = running ? getAgentMeta(running.step) : null
  const HeaderIcon = headerMeta?.Icon

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white/80 overflow-hidden">
      <button
        type="button"
        onClick={() => setOverride({ live, value: !expanded })}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50/80 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {HeaderIcon ? (
            <HeaderIcon active className="w-4 h-4 text-indigo-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          )}
          <span className="truncate">
            {running
              ? `${headerMeta?.verb ?? 'Working'}…`
              : `Agent Steps (${steps.length})`}
          </span>
          {live && (
            <span className="text-[10px] font-mono text-slate-400 shrink-0">{elapsed}s</span>
          )}
        </span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <ol className="border-t border-slate-100 px-3 py-3 bg-slate-50/40">
          {steps.map((item, idx) => {
            const meta = getAgentMeta(item.step)
            const Icon = meta.Icon
            const isRunning = item.status === 'running'
            const isLast = idx === steps.length - 1
            return (
              <li key={`${item.step}-${item.label}-${idx}`} className="relative flex items-start gap-2.5 text-xs">
                {/* connector line between step tiles */}
                {!isLast && (
                  <span
                    aria-hidden="true"
                    className="absolute left-3.5 top-8 bottom-0 w-px bg-slate-200"
                  />
                )}
                <div
                  className={`relative mt-0.5 w-7 h-7 shrink-0 rounded-lg border flex items-center justify-center ${meta.tone} ${
                    isRunning ? 'ring-2 ring-indigo-300/60 animate-pulse' : ''
                  }`}
                >
                  <Icon active={isRunning} className="w-4 h-4" />
                </div>
                <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-3'}`}>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-800">{item.label}</span>
                    <StepStatusIcon status={item.status} />
                    <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200/70">
                      {item.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug mt-0.5">{item.detail}</p>
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}
