import "./AgentCore.css";
import { AGENT_CORE_LABEL, type AgentCoreAbility, type AgentCoreMode } from "../lib/agentCoreSignals";

export type AgentCoreCallout = { id: AgentCoreAbility; label: string; value: string; note: string };

function Capsule() {
  return (
    <svg className="agent-core-capsule" viewBox="0 0 92 56" width="92" height="56">
      <rect className="agent-core-body" x="13" y="8" width="66" height="40" rx="20" />
      <rect className="agent-core-light" x="33" y="21.5" width="26" height="13" rx="6.5" />
    </svg>
  );
}

/**
 * The Agent's mark: the capsule with one word for what it is doing (Ready, Mic on, Working;
 * a typed draft stays Ready, so the word never suggests an open microphone). The light around it is the aura (AgentAura.tsx), which rises from behind the message
 * box; the mark itself only leans toward the box while the person types or speaks. It shows state
 * only. `compact` draws the capsule alone at 40px for the working rows inside a chat, over a small
 * light that breathes while the Agent works.
 */
export function AgentCore({ mode, compact = false }: { mode: AgentCoreMode; compact?: boolean }) {
  if (compact) return <span className="agent-core agent-core-compact" data-mode={mode} aria-hidden="true"><Capsule /></span>;
  return (
    <div className="agent-core" data-mode={mode} aria-hidden="true">
      <Capsule />
      <span className="agent-core-state">{AGENT_CORE_LABEL[mode]}</span>
    </div>
  );
}

/**
 * What the Agent can reach, as one quiet line under the message box. An entry brightens when the
 * draft would use that ability; the aura leans toward the same colour.
 */
export function AgentReach({ callouts, lit = [] }: { callouts: readonly AgentCoreCallout[]; lit?: readonly AgentCoreAbility[] }) {
  return (
    <dl className="agent-reach" aria-label="What the Agent can reach">
      {callouts.map(item => <div key={item.id} className="agent-reach-item" data-ability={item.id} data-lit={lit.includes(item.id) ? "true" : undefined} title={item.note}>
        <dt>{item.label}</dt>
        <dd className="agent-reach-value">{item.value}</dd>
        <dd className="sr-only">{item.note}</dd>
      </div>)}
    </dl>
  );
}
