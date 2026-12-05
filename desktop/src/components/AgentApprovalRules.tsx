import { useEffect, useState } from "react";
import { Check, Lock } from "lucide-react";
import {
  AGENT_ASK_FIRST_RULES,
  AGENT_ASK_FIRST_RULE_TEXT,
  AGENT_FIXED_RULES,
  parseAskFirstRules,
  type AgentAskFirstRule,
} from "../../../lib/axiom/agentRuntime/approvalRules";

/**
 * The person's plain-language approval rules. Stored on this device only, as a
 * preference: they can only make the Agent ask MORE often. The workspace
 * setting and the always-gated actions are enforced by the server either way.
 */
export function useAgentAskFirst(storageKey: string | null): [AgentAskFirstRule[], (rule: AgentAskFirstRule, ask: boolean) => void] {
  const read = () => {
    try {
      const saved = storageKey ? window.localStorage.getItem(storageKey) : null;
      return saved ? parseAskFirstRules(JSON.parse(saved)) ?? [] : [];
    } catch { return []; }
  };
  const [rules, setRules] = useState<AgentAskFirstRule[]>(read);
  // A workspace switch changes the key; pick up that workspace's own rules.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setRules(read()); }, [storageKey]);
  const update = (rule: AgentAskFirstRule, ask: boolean) => {
    setRules(current => {
      const next = AGENT_ASK_FIRST_RULES.filter(item => item === rule ? ask : current.includes(item));
      try { if (storageKey) window.localStorage.setItem(storageKey, JSON.stringify(next)); }
      catch { /* preference only; the choice still applies to this session */ }
      return next;
    });
  };
  return [rules, update];
}

export function AgentApprovalRules({ askFirst, onChange, disabled = false }: { askFirst: readonly AgentAskFirstRule[]; onChange: (rule: AgentAskFirstRule, ask: boolean) => void; disabled?: boolean }) {
  return (
    <section className="agent-approval-rules rounded-xl border border-white/12 bg-white/2.5 px-4 py-3" aria-label="Approval rules">
      <p className="text-xs font-medium text-zinc-200">Approval rules</p>
      <p className="mt-0.5 text-xs leading-5 text-zinc-400">Choose what the Agent may do without asking you in Build mode.</p>
      <ul className="mt-2 space-y-2">
        {AGENT_ASK_FIRST_RULES.map(rule => {
          const label = AGENT_ASK_FIRST_RULE_TEXT[rule].label;
          const ask = askFirst.includes(rule);
          return (
            <li key={rule} className="flex items-center justify-between gap-2">
              <span className="min-w-0 text-xs leading-5 text-zinc-200">{label}</span>
              <select
                data-help-id={`agent.rules.${rule}`}
                aria-label={label}
                value={ask ? "ask" : "allow"}
                disabled={disabled}
                onChange={event => onChange(rule, event.target.value === "ask")}
                className="agent-approval-rule-select shrink-0 rounded-md border border-white/12 bg-axiom-surface-2 px-2 py-1 text-xs text-zinc-100"
              >
                <option value="allow">Allow without asking</option>
                <option value="ask">Always ask</option>
              </select>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs font-medium text-zinc-300">Always allowed</p>
      <ul className="mt-1 space-y-1">
        {AGENT_FIXED_RULES.alwaysAllowed.map(text => <li key={text} className="flex items-start gap-1.5 text-xs leading-5 text-zinc-400"><Check size={12} className="mt-1 shrink-0" aria-hidden="true" />{text}</li>)}
      </ul>
      <p className="mt-3 text-xs font-medium text-zinc-300">Always asks a person</p>
      <ul className="mt-1 space-y-1">
        {AGENT_FIXED_RULES.alwaysAsks.map(text => <li key={text} className="flex items-start gap-1.5 text-xs leading-5 text-zinc-400"><Lock size={12} className="mt-1 shrink-0" aria-hidden="true" />{text}</li>)}
      </ul>
      <p className="mt-3 text-xs leading-5 text-zinc-500">Saved on this device. Your rules can only add approvals; workspace admins set the rest under Agent settings.</p>
    </section>
  );
}
