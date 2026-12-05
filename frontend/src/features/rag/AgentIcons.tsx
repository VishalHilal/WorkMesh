import { useSyncExternalStore, type ReactNode } from 'react'

/**
 * Custom task-based agent icons.
 * Each icon is a 24x24 stroke SVG. When `active` is true it plays a small
 * SMIL animation that matches the task (scan, search, write, flow, ...).
 * No CSS or extra dependency is needed.
 */

export interface AgentIconProps {
  active?: boolean
  className?: string
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mq = window.matchMedia(REDUCED_MOTION_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

function getReducedMotion() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

function usePrefersReducedMotion() {
  return useSyncExternalStore(subscribeReducedMotion, getReducedMotion, () => false)
}

function Svg({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

/** Input guardrail: shield with a scanning line */
export function GuardrailIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      {animate ? (
        <line x1="8" x2="16" y1="8" y2="8">
          <animate attributeName="y1" values="8;16;8" dur="1.4s" repeatCount="indefinite" />
          <animate attributeName="y2" values="8;16;8" dur="1.4s" repeatCount="indefinite" />
        </line>
      ) : (
        <path d="M9 12l2 2 4-4" />
      )}
    </Svg>
  )
}

/** Output guardrail: shield with redaction bars */
export function RedactIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      <line x1="9" x2="15" y1="10" y2="10" />
      <line x1="9" x2="13" y1="13.5" y2="13.5">
        {animate && (
          <animate attributeName="x2" values="9;15;9" dur="1.2s" repeatCount="indefinite" />
        )}
      </line>
    </Svg>
  )
}

/** Long-term memory: small neural network that pulses */
export function MemoryIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  const pulse = animate ? (
    <animate attributeName="r" values="1.8;2.8;1.8" dur="1.2s" repeatCount="indefinite" />
  ) : null
  return (
    <Svg className={className}>
      <line x1="6" y1="7" x2="12" y2="12" />
      <line x1="6" y1="17" x2="12" y2="12" />
      <line x1="12" y1="12" x2="18" y2="12" />
      <circle cx="6" cy="7" r="1.8">{pulse}</circle>
      <circle cx="6" cy="17" r="1.8" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="18" cy="12" r="1.8">{pulse}</circle>
    </Svg>
  )
}

/** Semantic retrieval: database with a magnifier that sweeps */
export function RetrieveIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <ellipse cx="10" cy="5.5" rx="6" ry="2.5" />
      <path d="M4 5.5v10c0 1.4 2.7 2.5 6 2.5" />
      <path d="M16 5.5v3" />
      <path d="M4 10.5c0 1.4 2.7 2.5 6 2.5" />
      <g>
        {animate && (
          <animateTransform
            attributeName="transform"
            type="translate"
            values="0 0; -2 -1.5; 0 0"
            dur="1.4s"
            repeatCount="indefinite"
          />
        )}
        <circle cx="16" cy="16" r="3" />
        <line x1="18.2" y1="18.2" x2="21" y2="21" />
      </g>
    </Svg>
  )
}

/** Grounded synthesis: sparkle that breathes */
export function SynthesisIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <g style={{ transformOrigin: '12px 12px' }}>
        {animate && (
          <animateTransform
            attributeName="transform"
            type="scale"
            values="1;1.18;1"
            additive="sum"
            dur="1.2s"
            repeatCount="indefinite"
          />
        )}
        <path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z" />
      </g>
      <path d="M19 16v4M17 18h4" />
    </Svg>
  )
}

/** Supervisor: router node with branches; dashes flow when active */
export function SupervisorIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  const flow = animate ? (
    <animate attributeName="stroke-dashoffset" values="6;0" dur="0.8s" repeatCount="indefinite" />
  ) : null
  return (
    <Svg className={className}>
      <circle cx="12" cy="6" r="2.2" />
      <circle cx="5.5" cy="18" r="2" />
      <circle cx="18.5" cy="18" r="2" />
      <path d="M11 8l-4.5 8" strokeDasharray="3 3">{flow}</path>
      <path d="M13 8l4.5 8" strokeDasharray="3 3">{flow}</path>
    </Svg>
  )
}

/** Knowledge agent: open book, right page flips */
export function KnowledgeIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <path d="M12 6c-1.5-1.5-4-2-7-2v14c3 0 5.5.5 7 2 1.5-1.5 4-2 7-2V4c-3 0-5.5.5-7 2z" />
      <line x1="12" y1="6" x2="12" y2="20" />
      <line x1="15" x2="17" y1="9" y2="9">
        {animate && (
          <animate attributeName="opacity" values="1;0.2;1" dur="1.1s" repeatCount="indefinite" />
        )}
      </line>
      <line x1="15" x2="17" y1="12" y2="12">
        {animate && (
          <animate
            attributeName="opacity"
            values="0.2;1;0.2"
            dur="1.1s"
            repeatCount="indefinite"
          />
        )}
      </line>
    </Svg>
  )
}

/** Office agent: document with a pen that writes */
export function OfficeIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5" />
      <line x1="8.5" y1="13" x2="15.5" y2="13" strokeDasharray="7" strokeDashoffset="0">
        {animate && (
          <animate
            attributeName="stroke-dashoffset"
            values="7;0;0;7"
            dur="1.6s"
            repeatCount="indefinite"
          />
        )}
      </line>
      <line x1="8.5" y1="16.5" x2="13" y2="16.5" strokeDasharray="4.5" strokeDashoffset="0">
        {animate && (
          <animate
            attributeName="stroke-dashoffset"
            values="4.5;4.5;0;4.5"
            dur="1.6s"
            repeatCount="indefinite"
          />
        )}
      </line>
    </Svg>
  )
}

/** Human approval: hand-off badge with a ring that pulses */
export function ApprovalIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="8">
        {animate && (
          <animate attributeName="r" values="8;9.5;8" dur="1.3s" repeatCount="indefinite" />
        )}
      </circle>
      <path d="M8.5 12.5l2.5 2.5 4.5-5" />
    </Svg>
  )
}

/** Remote MCP tool call: connected tool with a small execution spark */
export function McpToolIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <path d="M14.5 6.5a4 4 0 0 0-5.7 5.6l-4.3 4.3a2 2 0 0 0 2.8 2.8l4.3-4.3a4 4 0 0 0 5.6-5.7l-2.5 2.5-2.8-2.8z" />
      {animate && <circle cx="18.5" cy="5.5" r="1.5"><animate attributeName="r" values="1;2;1" dur="1s" repeatCount="indefinite" /></circle>}
    </Svg>
  )
}

/** Fallback for unknown steps: gear-like dot ring */
export function GenericStepIcon({ active, className }: AgentIconProps) {
  const reduced = usePrefersReducedMotion()
  const animate = !!active && !reduced
  return (
    <Svg className={className}>
      <circle cx="12" cy="12" r="3" />
      <g>
        {animate && (
          <animateTransform
            attributeName="transform"
            type="rotate"
            from="0 12 12"
            to="360 12 12"
            dur="3s"
            repeatCount="indefinite"
          />
        )}
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" />
      </g>
    </Svg>
  )
}
