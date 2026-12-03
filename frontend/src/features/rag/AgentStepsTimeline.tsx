import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Info,
  ShieldAlert,
  Workflow,
} from 'lucide-react'
import type { AgentStep } from './types'

interface AgentStepsTimelineProps {
  steps: AgentStep[]
}

function StepStatusIcon({ status }: { status: string }) {
  switch (status) {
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

export function AgentStepsTimeline({ steps }: AgentStepsTimelineProps) {
  const [expanded, setExpanded] = useState(false)

  if (steps.length === 0) return null

  return (
    <div className="rounded-xl border border-slate-200/80 bg-white/80 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50/80 transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5">
          <Workflow className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          <span>Agent Steps ({steps.length})</span>
        </span>
        {expanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <ol className="border-t border-slate-100 px-3 py-2.5 space-y-2 bg-slate-50/40">
          {steps.map((item, idx) => (
            <li key={`${item.step}-${idx}`} className="flex items-start gap-2 text-xs">
              <div className="mt-0.5">
                <StepStatusIcon status={item.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-slate-800">{item.label}</span>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.2 rounded bg-slate-100 text-slate-500 border border-slate-200/70">
                    {item.status}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 leading-snug mt-0.5">{item.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
