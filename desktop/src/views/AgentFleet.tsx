import { useCallback, useEffect, useRef, useState, type ComponentProps, type KeyboardEvent } from "react";
import { LayoutList, Plus, X } from "lucide-react";
import { AgentChatView } from "./AgentChatView";
import "./AgentFleet.css";
import { AgentFigure, agentFigureState } from "../components/AgentFigure";
import { desktopClient } from "../lib/desktopClient";
import type { AgentDraftRequest } from "../lib/agentDraftRequest";
import { AGENT_STATE_LABEL, MAX_FLEET_AGENTS, fleetCounts, sortFleet, type AgentSessionStatus } from "../lib/agentFleet";

type AgentChatViewProps = ComponentProps<typeof AgentChatView>;

interface FleetAgent {
  key: number;
  opened: number;
  /** "new" starts a fresh conversation; undefined reopens the most recent one (the first agent). */
  initial?: string;
  draft?: AgentDraftRequest;
}

/**
 * Several Agents at once. Each agent is a full chat session that keeps working while
 * you look at another one. The bar switches between them; the dashboard lists every
 * agent with the ones that need you first, and starts a new agent with a task.
 */
export function AgentFleet(props: AgentChatViewProps) {
  const nextKey = useRef(2);
  const [agents, setAgents] = useState<FleetAgent[]>([{ key: 1, opened: 1 }]);
  const [selected, setSelected] = useState(1);
  const [statuses, setStatuses] = useState<Record<number, AgentSessionStatus>>({});
  const [dashboard, setDashboard] = useState(false);
  const [task, setTask] = useState("");
  const taskRef = useRef<HTMLTextAreaElement>(null);
  const dashboardButton = useRef<HTMLButtonElement>(null);

  const statusFor = (key: number) => statuses[key] ?? null;
  const selectedStatus = statusFor(selected);
  // App control belongs to the agent on screen; don't switch away while it is operating the app.
  const selectedDriving = selectedStatus?.state === "working" && selectedStatus.detail === "Operating the app";
  const counts = fleetCounts(agents.map(agent => statusFor(agent.key)));
  const full = agents.length >= MAX_FLEET_AGENTS;

  const report = useCallback((key: number, status: AgentSessionStatus) => {
    setStatuses(current => JSON.stringify(current[key]) === JSON.stringify(status) ? current : { ...current, [key]: status });
  }, []);

  function select(key: number) {
    if (selectedDriving && key !== selected) return;
    setSelected(key);
    setDashboard(false);
  }

  function startAgent(text?: string) {
    if (full || selectedDriving) return;
    const key = nextKey.current++;
    const trimmed = text?.trim();
    const draft: AgentDraftRequest | undefined = trimmed && desktopClient.config ? {
      text: trimmed, context: desktopClient.config, revision: desktopClient.getContextRevision(),
      identityKey: JSON.stringify(props.identity), send: true, keepMode: true,
    } : undefined;
    setAgents(current => [...current, { key, opened: key, initial: "new", ...(draft ? { draft } : {}) }]);
    setSelected(key);
    setDashboard(false);
    setTask("");
  }

  function closeAgent(key: number) {
    if (agents.length <= 1 || statusFor(key)?.state === "working") return;
    const remaining = agents.filter(agent => agent.key !== key);
    setAgents(remaining);
    setStatuses(current => { const next = { ...current }; delete next[key]; return next; });
    if (key === selected) setSelected(remaining[remaining.length - 1].key);
  }

  useEffect(() => {
    if (dashboard) taskRef.current?.focus();
  }, [dashboard]);

  // Work handed to the Agent from elsewhere (Home's plan hand-off, a skill, local code, Airflow) goes to
  // the chat on screen, so show that chat rather than leaving the Agents list over it.
  const handedOver = props.requestedDraft ?? props.requestedSkill ?? props.requestedLocalCode ?? props.requestedAirflow;
  useEffect(() => {
    if (handedOver) setDashboard(false);
  }, [handedOver]);


  function onDashboardKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Escape") { event.preventDefault(); setDashboard(false); dashboardButton.current?.focus(); }
  }

  const titleOf = (key: number) => statusFor(key)?.title?.trim() || (statusFor(key)?.conversationId ? "Untitled chat" : "New agent");

  return <div className="agent-fleet">
    <div className="agent-fleet-bar" role="toolbar" aria-label="Agents">
      <button ref={dashboardButton} data-help-id="agent.fleet.dashboard" type="button" aria-pressed={dashboard} onClick={() => setDashboard(open => !open)} className="agent-fleet-dashboard-button">
        <LayoutList size={14} aria-hidden="true" />Agents
        {counts.needs_you > 0 && <span className="agent-fleet-count" data-state="needs_you">{counts.needs_you} need{counts.needs_you === 1 ? "s" : ""} you</span>}
        {counts.working > 0 && <span className="agent-fleet-count" data-state="working">{counts.working} working</span>}
      </button>
      {agents.length > 1 && <div className="agent-fleet-tabs" role="tablist" aria-label="Open agents">
        {agents.map(agent => {
          const status = statusFor(agent.key);
          return <button key={agent.key} data-help-id="agent.fleet.tab" role="tab" type="button" aria-selected={agent.key === selected && !dashboard}
            disabled={selectedDriving && agent.key !== selected} onClick={() => select(agent.key)} className="agent-fleet-tab"
            title={`${titleOf(agent.key)} · ${status ? AGENT_STATE_LABEL[status.state] : "Starting"}`}>
            <span className="agent-fleet-dot" data-state={status?.state ?? "idle"} aria-hidden="true" />
            <span className="agent-fleet-tab-title">{titleOf(agent.key)}</span>
            <span className="sr-only">, {status ? AGENT_STATE_LABEL[status.state] : "Starting"}</span>
          </button>;
        })}
      </div>}
      <button data-help-id="agent.fleet.new" type="button" disabled={full || selectedDriving} onClick={() => startAgent()} title={full ? `Up to ${MAX_FLEET_AGENTS} agents can be open at once. Close one first.` : "Start another agent that works alongside this one"} className="agent-fleet-new">
        <Plus size={14} aria-hidden="true" />New agent
      </button>
    </div>

    {dashboard && <section className="agent-fleet-dashboard" aria-labelledby="agent-fleet-heading" onKeyDown={onDashboardKey}>
      <div className="agent-fleet-dashboard-inner">
        <header className="agent-fleet-dashboard-head">
          <h2 id="agent-fleet-heading">Agents</h2>
          <p>{agents.length} open agent{agents.length === 1 ? "" : "s"} · {counts.needs_you} need{counts.needs_you === 1 ? "s" : ""} you · {counts.working} working · {counts.idle} idle</p>
        </header>
        {/* The list is the agents running now, not every chat: say where the rest are, so the count isn't mistaken for missing chats. */}
        <p className="agent-fleet-history-note">Earlier chats aren't listed here. Open an agent, then Chat options → Search chats.</p>
        <ul className="agent-fleet-list" aria-label="Open agents, the ones that need you first">
          {sortFleet(agents.map(agent => ({ ...agent, status: statusFor(agent.key) }))).map(agent => <li key={agent.key} className="agent-fleet-row" data-selected={agent.key === selected || undefined}>
            <button data-help-id="agent.fleet.open" type="button" disabled={selectedDriving && agent.key !== selected} onClick={() => select(agent.key)} className="agent-fleet-row-main">
              <AgentFigure state={agentFigureState(agent.status)} size={20} className="agent-fleet-row-figure" />
              <span className="agent-fleet-row-text">
                <span className="agent-fleet-row-title">{titleOf(agent.key)}</span>
                <span className="agent-fleet-row-detail">{agent.status?.detail ?? "Starting…"}</span>
              </span>
              <span className="agent-fleet-row-state" data-state={agent.status?.state ?? "idle"}>{agent.status ? AGENT_STATE_LABEL[agent.status.state] : "Starting"}</span>
            </button>
            {agents.length > 1 && <button data-help-id="agent.fleet.close" type="button" aria-label={`Close ${titleOf(agent.key)}`} disabled={agent.status?.state === "working"}
              title={agent.status?.state === "working" ? "Stop it first. Closing never cancels work silently." : "Close this agent. Its conversation stays in history."} onClick={() => closeAgent(agent.key)} className="agent-fleet-row-close"><X size={14} aria-hidden="true" /></button>}
          </li>)}
        </ul>
        <form className="agent-fleet-dispatch" aria-label="Start a new agent" onSubmit={event => { event.preventDefault(); if (task.trim()) startAgent(task); }}>
          <label htmlFor="agent-fleet-task" className="agent-fleet-dispatch-label">Give a new agent a task</label>
          <textarea id="agent-fleet-task" ref={taskRef} data-help-id="agent.fleet.task" rows={2} value={task} disabled={full} onChange={event => setTask(event.target.value)}
            onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); if (task.trim()) startAgent(task); } }}
            placeholder={full ? `Up to ${MAX_FLEET_AGENTS} agents can be open at once. Close one to start another.` : "Fix the flaky login test on a v19/ branch…"} />
          <div className="agent-fleet-dispatch-bar">
            <span>It starts in Build mode in its own chat. Merges, staging and production still wait for an approval.</span>
            <button data-help-id="agent.fleet.start" type="submit" disabled={full || !task.trim()} className="btn-primary">Start agent</button>
          </div>
        </form>
      </div>
    </section>}

    <div className="agent-fleet-sessions" hidden={dashboard}>
      {agents.map(agent => {
        const onScreen = agent.key === selected;
        return <AgentChatView key={agent.key} {...props}
          initialConversation={agent.initial}
          visible={onScreen && !dashboard}
          appControl={onScreen ? props.appControl : undefined}
          requestedDraft={agent.draft ?? (onScreen ? props.requestedDraft : undefined)}
          onDraftLoaded={loaded => {
            if (agent.draft && loaded === agent.draft) setAgents(current => current.map(item => item.key === agent.key ? { key: item.key, opened: item.opened, initial: item.initial } : item));
            else props.onDraftLoaded?.(loaded);
          }}
          requestedSkill={onScreen ? props.requestedSkill : undefined}
          requestedLocalCode={onScreen ? props.requestedLocalCode : undefined}
          requestedAirflow={onScreen ? props.requestedAirflow : undefined}
          deferNewConversation={agent.initial === "new" ? false : props.deferNewConversation}
          onStatus={status => report(agent.key, status)} />;
      })}
    </div>
  </div>;
}
