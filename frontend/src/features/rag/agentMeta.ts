import type { ReactElement } from 'react'
import {
  ApprovalIcon,
  GenericStepIcon,
  GuardrailIcon,
  KnowledgeIcon,
  MemoryIcon,
  McpToolIcon,
  OfficeIcon,
  RedactIcon,
  RetrieveIcon,
  SupervisorIcon,
  SynthesisIcon,
  type AgentIconProps,
} from './AgentIcons'

export interface AgentMeta {
  Icon: (props: AgentIconProps) => ReactElement
  /** Tailwind classes for the icon tile (literal strings so Tailwind can see them) */
  tone: string
  /** Short verb shown while the step is running */
  verb: string
}

const AGENT_META: Record<string, AgentMeta> = {
  guardrail: {
    Icon: GuardrailIcon,
    tone: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    verb: 'Scanning input',
  },
  output_guardrail: {
    Icon: RedactIcon,
    tone: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    verb: 'Checking answer for sensitive data',
  },
  long_term_memory: {
    Icon: MemoryIcon,
    tone: 'bg-violet-50 text-violet-600 border-violet-200',
    verb: 'Recalling preferences',
  },
  pgvector_retrieve: {
    Icon: RetrieveIcon,
    tone: 'bg-sky-50 text-sky-600 border-sky-200',
    verb: 'Searching documents',
  },
  gemini_synthesis: {
    Icon: SynthesisIcon,
    tone: 'bg-indigo-50 text-indigo-600 border-indigo-200',
    verb: 'Writing answer',
  },
  supervisor: {
    Icon: SupervisorIcon,
    tone: 'bg-purple-50 text-purple-600 border-purple-200',
    verb: 'Routing request',
  },
  knowledge_agent: {
    Icon: KnowledgeIcon,
    tone: 'bg-indigo-50 text-indigo-600 border-indigo-200',
    verb: 'Reading knowledge base',
  },
  office_agent: {
    Icon: OfficeIcon,
    tone: 'bg-amber-50 text-amber-600 border-amber-200',
    verb: 'Drafting',
  },
  human_approval: {
    Icon: ApprovalIcon,
    tone: 'bg-amber-50 text-amber-600 border-amber-200',
    verb: 'Waiting for approval',
  },
  mcp_router: {
    Icon: McpToolIcon,
    tone: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    verb: 'Selecting remote tool',
  },
  mcp_tool: {
    Icon: McpToolIcon,
    tone: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    verb: 'Calling remote tool',
  },
}

const FALLBACK_META: AgentMeta = {
  Icon: GenericStepIcon,
  tone: 'bg-slate-50 text-slate-500 border-slate-200',
  verb: 'Working',
}

export function getAgentMeta(stepId: string): AgentMeta {
  return AGENT_META[stepId] ?? FALLBACK_META
}
