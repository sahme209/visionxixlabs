/**
 * Connectors: every service the V19 Agent can use, in one place inside Apps & Skills.
 * Admins connect (browser sign-in or an API token) and set the Agent rule per connector:
 * Allowed, Reads only (default), Ask every time, Blocked. Members can ask an admin to add one.
 * Labels stay honest: Tested (V19 tested it live), Official · preview (run by the vendor, not yet
 * tested by V19), Community (open source that runs on your own computer).
 * "Needs you" sits on top: broken connections, unfinished sign-ins and team requests, each with its one
 * button (shared rules in connectorAttention.ts, same as the cockpit).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-shell";
import { Plus, Search, X } from "lucide-react";
import {
  desktopClient,
  type ConnectorMarketplaceData, type ConnectorMode, type ConnectorState, type ConnectorToolView, type MarketplaceConnector, type MarketplaceCustomServer,
} from "../lib/desktopClient";
import "./ConnectorMarketplace.css";
import {
  CONNECTOR_CATEGORIES, CONNECTOR_MODE_OPTIONS, CONNECTOR_STATE_LABEL, CONNECTOR_STATUS_HELP, CONNECTOR_STATUS_LABEL, TOOL_RULE_OPTIONS, connectorErrorText, toolRuleSummary,
} from "../../../lib/integrations/connectorMarketplace/connectorLabels";
import { checkedAgo, connectorAttention, type AttentionItem } from "../../../lib/integrations/connectorMarketplace/connectorAttention";
import { activityLine, agoShort, type ConnectorActivity } from "../../../lib/integrations/connectorMarketplace/connectorActivity";

const CATEGORIES = CONNECTOR_CATEGORIES;
const STATUS_LABEL = CONNECTOR_STATUS_LABEL;
const STATUS_HELP = CONNECTOR_STATUS_HELP;
const MODES = CONNECTOR_MODE_OPTIONS;
const STATE_LABEL: Record<ConnectorState, string> = CONNECTOR_STATE_LABEL;
const friendly = connectorErrorText;

type Selected = { kind: "catalog"; id: string } | { kind: "custom"; id: string } | null;

/** Built-in, computer-only and "through another connector" entries have no connection of their own. */
function stateText(c: MarketplaceConnector): { state: ConnectorState | "other"; label: string } {
  if (c.state === "blocked") return { state: "blocked", label: STATE_LABEL.blocked };
  if (c.connection.kind === "native") return { state: "other", label: "Built into V19" };
  if (c.connection.kind === "local") return { state: "other", label: "Runs on your computer" };
  if (c.connection.kind === "via") return { state: "other", label: "Through another connector" };
  return { state: c.state, label: STATE_LABEL[c.state] };
}

function hostOf(c: MarketplaceConnector): string | null {
  if (c.connection.kind !== "remote") return null;
  try { return new URL(c.connection.url).host; } catch { return null; }
}

export function ConnectorMarketplace({ query, compact = false, onShowAll, onOpenSettings, onOpenApps }: {
  query: string; compact?: boolean; onShowAll?: () => void; onOpenSettings: () => void; onOpenApps: () => void;
}) {
  const [data, setData] = useState<ConnectorMarketplaceData | null>(null);
  const [issue, setIssue] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [selected, setSelected] = useState<Selected>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [requestNote, setRequestNote] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [custom, setCustom] = useState({ url: "", title: "", token: "" });
  const [declining, setDeclining] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState("");
  const mounted = useRef(true);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);
  const poll = useRef<number | null>(null);

  const load = useCallback(async () => {
    let result: Awaited<ReturnType<typeof desktopClient.listConnectors>>;
    try { result = await desktopClient.listConnectors(); } catch { result = { ok: false, error: "connectors_unavailable" }; }
    if (!mounted.current) return null;
    if (result.ok) { setData(result.data); setIssue(null); return result.data; }
    setIssue(friendly(result.error)); return null;
  }, []);
  useEffect(() => { mounted.current = true; void load(); return () => { mounted.current = false; if (poll.current) window.clearInterval(poll.current); }; }, [load]);

  const byId = useMemo(() => new Map((data?.connectors ?? []).map((c) => [c.id, c])), [data]);
  const q = query.trim().toLowerCase();
  const visible = useMemo(() => (data?.connectors ?? []).filter((c) =>
    (!category || c.category === category) && (!onlyConnected || c.state === "connected") &&
    (!q || `${c.name} ${c.publisher} ${c.summary} ${c.category}`.toLowerCase().includes(q)),
  ).sort((a, b) => Number(b.state === "connected") - Number(a.state === "connected")), [data, category, onlyConnected, q]);
  const shown = compact ? visible.slice(0, 12) : visible;
  const connectedCount = (data?.connectors ?? []).filter((c) => c.state === "connected").length + (data?.custom ?? []).filter((c) => c.state === "connected").length;
  const canManage = data?.canManage === true;
  const current = selected?.kind === "catalog" ? byId.get(selected.id) ?? null : null;
  const currentCustom = selected?.kind === "custom" ? data?.custom.find((c) => c.id === selected.id) ?? null : null;

  const detailRef = useRef<HTMLDivElement | null>(null);
  function select(next: Selected) { setSelected(next); setNotice(null); setToken(""); setShowToken(false); setRequestNote(""); }
  useEffect(() => { if (selected) detailRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }); }, [selected]);

  /** After a browser sign-in starts, watch for it to finish (up to 3 minutes). */
  function watchSignIn(connectorId: string) {
    if (poll.current) window.clearInterval(poll.current);
    const started = Date.now();
    poll.current = window.setInterval(async () => {
      const next = await load();
      const state = next?.connectors.find((c) => c.id === connectorId)?.state;
      if (state && state !== "pending_sign_in" || Date.now() - started > 180_000) {
        if (poll.current) window.clearInterval(poll.current); poll.current = null;
        if (mounted.current) setNotice(state === "connected" ? "Connected. The Agent can use it within the rule you set." : state === "pending_sign_in" ? "Still waiting for the sign-in. Finish it in your browser, or press Connect again." : "Sign-in didn't finish. Press Connect to try again.");
      }
    }, 3000);
  }

  async function connect(c: MarketplaceConnector, withToken?: string) {
    setBusy(c.id); setNotice(null);
    const result = await desktopClient.connectorAction({ action: "connect", connectorId: c.id, ...(withToken ? { token: withToken } : {}) });
    if (!mounted.current) return;
    setBusy(null);
    if (!result.ok) { setNotice(friendly(result.error)); return; }
    const r = result.data;
    if ("status" in r && r.status === "sign_in") {
      setNotice(`Opening ${c.publisher}'s sign-in in your browser. Come back here when you're done.`);
      try { await open(r.authorizationUrl); } catch { setNotice("The browser couldn't be opened. Try again."); }
      watchSignIn(c.id);
    } else if ("status" in r && r.status === "token_required") { setShowToken(true); setNotice(r.detail); }
    else if ("status" in r && r.status === "connected") { setToken(""); setShowToken(false); setNotice(`Connected · ${r.tools} tools (${r.readOnlyTools} read-only).`); }
    await load();
  }

  async function act(key: string, input: Parameters<typeof desktopClient.connectorAction>[0], done: string) {
    setBusy(key); setNotice(null);
    const result = await desktopClient.connectorAction(input);
    if (!mounted.current) return;
    setBusy(null);
    setNotice(result.ok ? done : friendly(result.error));
    await load();
  }

  async function addCustom() {
    setBusy("custom"); setNotice(null);
    const result = await desktopClient.connectorAction({ action: "connect_custom", url: custom.url.trim(), ...(custom.title.trim() ? { title: custom.title.trim() } : {}), ...(custom.token.trim() ? { token: custom.token.trim() } : {}) });
    if (!mounted.current) return;
    setBusy(null);
    if (!result.ok) { setNotice(friendly(result.error)); return; }
    const r = result.data;
    if ("status" in r && r.status === "sign_in") { try { await open(r.authorizationUrl); } catch { /* shown below */ } setNotice("Finish the sign-in in your browser, then press Refresh."); }
    else if ("status" in r && r.status === "token_required") setNotice(r.detail);
    else { setCustom({ url: "", title: "", token: "" }); setAddOpen(false); setNotice("Server added."); }
    await load();
  }

  function primaryAction(c: MarketplaceConnector) {
    if (c.state === "blocked") return <span className="connector-muted">Blocked by admin</span>;
    if (c.state === "connected") return <button type="button" className="btn-secondary btn-sm" onClick={() => select({ kind: "catalog", id: c.id })}>Manage</button>;
    const conn = c.connection;
    if (conn.kind === "native") {
      const label = conn.destination === "apps" ? "Open in Apps" : conn.destination.startsWith("settings:") ? "Open Settings" : "Open in cockpit ↗";
      const go = () => conn.destination === "apps" ? onOpenApps() : conn.destination.startsWith("settings:") ? onOpenSettings() : void open(`${desktopClient.config.apiBase}/control/integrations`).catch(() => setNotice("The cockpit couldn't be opened."));
      return <button type="button" className="btn-secondary btn-sm" onClick={go}>{label}</button>;
    }
    if (conn.kind === "local") return <button type="button" className="btn-secondary btn-sm" onClick={() => select({ kind: "catalog", id: c.id })}>Details</button>;
    if (conn.kind === "via") { const via = byId.get(conn.via); return <button type="button" className="btn-secondary btn-sm" onClick={() => select({ kind: "catalog", id: c.id })}>{via?.state === "connected" ? "How to use" : `Via ${via?.name ?? conn.via}`}</button>; }
    if (!canManage) return c.request ? <span className="connector-muted">Requested</span> : <button type="button" className="btn-secondary btn-sm" onClick={() => select({ kind: "catalog", id: c.id })}>Ask an admin</button>;
    return <button type="button" className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => { select({ kind: "catalog", id: c.id }); void connect(c); }}>{busy === c.id ? "Connecting…" : c.state === "not_connected" ? "Connect" : "Connect again"}</button>;
  }

  function modeControl(key: string, mode: ConnectorMode, name: string) {
    return <label className="connector-field"><span>What the Agent may do</span>
      <select value={mode} disabled={!canManage || busy !== null} aria-describedby={`mode-help-${key}`} onChange={(e) => {
        const next = e.target.value as ConnectorMode;
        setData((d) => d && { ...d, connectors: d.connectors.map((c) => (c.id === key ? { ...c, mode: next } : c)), custom: d.custom.map((c) => (c.key === key ? { ...c, mode: next } : c)) });
        void act(`mode:${key}`, { action: "set_mode", key, mode: next }, `${name}: ${MODES.find((m) => m.id === next)?.label}.`);
      }}>
        {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      <small id={`mode-help-${key}`}>{MODES.find((m) => m.id === mode)?.help}{!canManage && " Only owners and admins change this."}</small>
    </label>;
  }

  /** Per-tool switch: shown at once, the reload after the call puts back the server's answer. */
  function toolRules(serverId: string, name: string, tools: readonly ConnectorToolView[] = []) {
    if (!tools.length) return null;
    const setRule = (tool: string, rule: ConnectorToolView["rule"]) => {
      const patch = (list?: ConnectorToolView[]) => list?.map((t) => (t.name === tool ? { ...t, rule } : t));
      setData((d) => d && { ...d, connectors: d.connectors.map((c) => (c.serverId === serverId ? { ...c, tools: patch(c.tools) } : c)), custom: d.custom.map((c) => (c.id === serverId ? { ...c, tools: patch(c.tools) } : c)) });
      void act(`tool:${serverId}:${tool}`, { action: "tool_rule", serverId, tool, rule }, `${name} · ${tool}: ${TOOL_RULE_OPTIONS.find((o) => o.id === rule)?.label}.`);
    };
    return <div className="connector-tools">
      <p className="connector-help"><strong>{toolRuleSummary(tools)}</strong> · On follows the rule above, Ask waits for a person every time, Off stops the Agent calling it.</p>
      <ul aria-label={`${name} tools`}>{tools.map((t) => <li key={t.name} data-rule={t.rule}>
        <code title={t.name}>{t.name}</code>
        {t.readOnly && <small>reads</small>}
        {canManage
          ? <span role="radiogroup" aria-label={`${t.name} rule`} className="connector-tool-switch">{TOOL_RULE_OPTIONS.map((o) => <button key={o.id} type="button" role="radio" aria-checked={t.rule === o.id} title={o.help} onClick={() => { if (t.rule !== o.id) setRule(t.name, o.id); }}>{o.label}</button>)}</span>
          : <small title={TOOL_RULE_OPTIONS.find((o) => o.id === t.rule)?.help}>{TOOL_RULE_OPTIONS.find((o) => o.id === t.rule)?.label}</small>}
      </li>)}</ul>
    </div>;
  }

  function activityList(name: string, a: ConnectorActivity | null | undefined) {
    if (!a || a.recent.length === 0) return <p className="connector-help">The Agent hasn't called {name} in the last 7 days.</p>;
    return <div className="connector-activity">
      <p className="connector-help"><strong>Agent activity</strong> · {activityLine(a)}{a.approved ? ` · ${a.approved} approved by a person` : ""}</p>
      <ul aria-label={`${name} recent calls`}>{a.recent.map((e, i) => <li key={`${e.at}-${i}`} data-ok={e.ok}>
        <span className="connector-dot" data-state={e.ok ? "connected" : "needs_reconnect"} aria-hidden />
        <code>{e.tool}</code>
        <small>{e.ok ? "worked" : e.reason ?? "failed"}{e.approvedByPerson ? " · approved by a person" : ""}</small>
        <small className="connector-activity-when">{agoShort(e.at, now)}</small>
      </li>)}</ul>
    </div>;
  }

  function detail(c: MarketplaceConnector) {
    const conn = c.connection; const host = hostOf(c); const via = conn.kind === "via" ? byId.get(conn.via) : null;
    return <section className="connector-detail" aria-label={`${c.name} details`}>
      <header>
        <div><h3>{c.name}</h3><p>{c.publisher} · <span className="connector-badge" data-status={c.status}>{STATUS_LABEL[c.status]}</span></p></div>
        <button type="button" className="connector-close" aria-label="Close details" onClick={() => select(null)}><X size={14} aria-hidden /></button>
      </header>
      <p className="connector-summary">{c.summary}</p>
      <p className="connector-help">{STATUS_HELP[c.status]}</p>
      {conn.kind === "remote" && <dl className="connector-facts">
        <div><dt>Status</dt><dd><span className="connector-dot" data-state={c.state} aria-hidden />{STATE_LABEL[c.state]}</dd></div>
        <div><dt>Server</dt><dd>{host}</dd></div>
        {c.state === "connected" && <div><dt>Tools</dt><dd>{c.toolCount} ({c.readOnlyToolCount} read-only)</dd></div>}
        {c.lastCheck?.at && <div><dt>Last check</dt><dd>{new Date(c.lastCheck.at).toLocaleString()}</dd></div>}
      </dl>}
      {conn.kind === "via" && <p className="connector-help">{c.name} has no official server of its own yet. {via?.state === "connected" ? `${via.name} is connected: turn on the ${c.name} actions in ${via.name}, and the Agent can use them.` : `Connect ${via?.name ?? conn.via}, then turn on the ${c.name} actions there.`} {via && via.state !== "connected" && <button type="button" className="connector-link" onClick={() => select({ kind: "catalog", id: via.id })}>Open {via.name}</button>}</p>}
      {conn.kind === "local" && <p className="connector-help">Runs on a person's own computer ({conn.packageType}: <code>{conn.package}</code>). The cloud Agent can't use it yet. {conn.repositoryUrl && <button type="button" className="connector-link" onClick={() => void open(conn.repositoryUrl as string).catch(() => setNotice("The link couldn't be opened."))}>Review the source ↗</button>}</p>}
      {(conn.kind === "remote" || conn.kind === "via") && modeControl(c.id, c.mode, c.name)}
      {conn.kind === "remote" && c.state === "connected" && activityList(c.name, c.activity)}
      {conn.kind === "remote" && c.state === "connected" && c.serverId && toolRules(c.serverId, c.name, c.tools)}
      {conn.kind === "remote" && canManage && c.state !== "blocked" && <div className="connector-actions">
        <button type="button" className="btn-primary" disabled={busy !== null} onClick={() => void connect(c)}>{busy === c.id ? "Connecting…" : c.state === "connected" ? "Check again" : c.state === "not_connected" ? `Connect ${c.name}` : "Connect again"}</button>
        <button type="button" className="connector-link" onClick={() => setShowToken((v) => !v)} aria-expanded={showToken}>{showToken ? "Hide API token" : "Use an API token instead"}</button>
        {c.serverId && c.state !== "not_connected" && <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void act(`dis:${c.id}`, { action: "disconnect", serverId: c.serverId as string }, `${c.name} disconnected and its saved sign-in deleted.`)}>Disconnect</button>}
      </div>}
      {conn.kind === "remote" && canManage && showToken && <form className="connector-token" onSubmit={(e) => { e.preventDefault(); if (token.trim()) void connect(c, token.trim()); }}>
        <label className="connector-field"><span>API token from {c.publisher}</span>
          <input type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste token" maxLength={4096} />
          <small>Stored encrypted for this workspace and sent only to {host}. Nobody can read it back.</small>
        </label>
        <button type="submit" className="btn-primary" disabled={!token.trim() || busy !== null}>Connect with token</button>
      </form>}
      {conn.kind === "remote" && !canManage && !c.request && c.declined?.byYou && c.state === "not_connected" && <p className="connector-help">An admin declined your request on {new Date(c.declined.at).toLocaleDateString()}{c.declined.note ? `: “${c.declined.note}”` : "."} You can ask again below.</p>}
      {conn.kind === "remote" && canManage && c.request && c.state === "not_connected" && (declining === c.id ? declineForm(c.id, c.name) : <p className="connector-help">{c.request.byYou ? "You" : "A teammate"} asked for it on {new Date(c.request.at).toLocaleDateString()}{c.request.note ? `: “${c.request.note}”` : "."} <button type="button" className="connector-link" onClick={() => { setDeclining(c.id); setDeclineNote(""); }}>Decline request</button></p>)}
      {conn.kind === "remote" && !canManage && c.state !== "connected" && c.state !== "blocked" && (c.request ? <p className="connector-help">Requested {c.request.byYou ? "by you" : "by a teammate"} on {new Date(c.request.at).toLocaleDateString()}. An admin connects it.</p> : <form className="connector-token" onSubmit={(e) => { e.preventDefault(); void act(`req:${c.id}`, { action: "request", connectorId: c.id, ...(requestNote.trim() ? { note: requestNote.trim() } : {}) }, "Sent. Your admins see the request in Apps & Skills.") }}>
        <label className="connector-field"><span>Why you need it (optional)</span><input value={requestNote} maxLength={280} onChange={(e) => setRequestNote(e.target.value)} placeholder="Read Jira tickets during release reviews" /></label>
        <button type="submit" className="btn-primary" disabled={busy !== null}>Ask an admin</button>
      </form>)}
    </section>;
  }

  function customDetail(s: MarketplaceCustomServer) {
    return <section className="connector-detail" aria-label={`${s.title} details`}>
      <header><div><h3>{s.title}</h3><p>{s.host} · added by your workspace</p></div><button type="button" className="connector-close" aria-label="Close details" onClick={() => select(null)}><X size={14} aria-hidden /></button></header>
      <dl className="connector-facts"><div><dt>Status</dt><dd><span className="connector-dot" data-state={s.state} aria-hidden />{STATE_LABEL[s.state]}</dd></div><div><dt>Tools</dt><dd>{s.toolCount} ({s.readOnlyToolCount} read-only)</dd></div></dl>
      {modeControl(s.key, s.mode, s.title)}
      {s.state === "connected" && activityList(s.title, s.activity)}
      {s.state === "connected" && toolRules(s.id, s.title, s.tools)}
      {canManage && <div className="connector-actions"><button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void act(`dis:${s.id}`, { action: "disconnect", serverId: s.id }, `${s.title} removed.`)}>Remove</button></div>}
    </section>;
  }

  function declineForm(id: string, name: string) {
    return <form className="connector-token" onSubmit={(e) => { e.preventDefault(); void act(`decline:${id}`, { action: "decline", connectorId: id, ...(declineNote.trim() ? { note: declineNote.trim() } : {}) }, `Request for ${name} declined. The person who asked gets an email.`).then(() => { setDeclining(null); setDeclineNote(""); }); }}>
      <label className="connector-field"><span>Note for the person who asked (optional)</span><input autoFocus value={declineNote} maxLength={280} onChange={(e) => setDeclineNote(e.target.value)} placeholder="We use Jira for this" /></label>
      <div className="connector-actions"><button type="submit" className="btn-secondary btn-sm" disabled={busy !== null}>{busy === `decline:${id}` ? "Declining…" : "Decline request"}</button><button type="button" className="connector-link" onClick={() => { setDeclining(null); setDeclineNote(""); }}>Cancel</button></div>
    </form>;
  }

  const attention = data ? connectorAttention({ connectors: data.connectors, custom: data.custom, canManage }) : [];
  function attentionButton(item: AttentionItem) {
    if (!item.action) return null;
    if (item.secondary && declining === item.id) return null;
    const second = item.secondary ? <button type="button" className="btn-secondary btn-sm" disabled={busy !== null} onClick={() => { setDeclining(item.id); setDeclineNote(""); }}>{item.secondary.label}</button> : null;
    const c = item.custom ? null : byId.get(item.id);
    if (item.action.kind === "open" || !c) return <button type="button" className="btn-secondary btn-sm" onClick={() => select(item.custom ? { kind: "custom", id: item.id } : { kind: "catalog", id: item.id })}>{item.action.label}</button>;
    return <span className="connector-attention-actions">{second}<button type="button" className="btn-primary btn-sm" disabled={busy !== null} onClick={() => { select({ kind: "catalog", id: c.id }); void connect(c); }}>{busy === c.id ? "Connecting…" : item.action.label}</button></span>;
  }

  return <section className="connector-market" aria-labelledby="connectors-heading">
    <div className="connector-head">
      <div>
        <h2 id="connectors-heading">Connectors</h2>
        <p>Services the V19 Agent can use for you. {data ? `${connectedCount} connected · ${data.connectors.length} available.` : ""} Admins decide what the Agent may do with each one, and every call is in the audit log.</p>
      </div>
      <div className="connector-head-actions">
        {canManage && !compact && <button type="button" className="btn-secondary" onClick={() => setAddOpen((v) => !v)} aria-expanded={addOpen}><Plus size={14} aria-hidden /> Add by address</button>}
        {compact && onShowAll && <button type="button" className="btn-secondary" onClick={onShowAll}>All connectors</button>}
      </div>
    </div>
    {!compact && <p className="connector-key" aria-label="Label key">{(["tested", "official", "community"] as const).map((s) => <span key={s}><span className="connector-badge" data-status={s}>{STATUS_LABEL[s]}</span> {STATUS_HELP[s]}</span>)}</p>}
    {data && attention.length > 0 && <section className="connector-attention" aria-labelledby="connector-attention-heading">
      <h3 id="connector-attention-heading">Needs you <span>· {attention.length}</span></h3>
      <ul>{attention.slice(0, compact ? 3 : attention.length).map((item) => <li key={item.key} data-tone={item.tone}>
        <span className="connector-attention-dot" aria-hidden />
        <div><strong>{item.title}</strong><p>{item.reason}</p></div>
        {attentionButton(item)}
        {item.secondary && declining === item.id && declineForm(item.id, byId.get(item.id)?.name ?? item.id)}
      </li>)}</ul>
    </section>}
    {addOpen && canManage && <form className="connector-detail" onSubmit={(e) => { e.preventDefault(); void addCustom(); }} aria-label="Add a server by address">
      <header><div><h3>Add a server by address</h3><p>Any hosted MCP server that uses streamable HTTP over https.</p></div></header>
      <div className="connector-grid-fields">
        <label className="connector-field"><span>Server address</span><input type="url" required value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} placeholder="https://mcp.example.com/mcp" /></label>
        <label className="connector-field"><span>Name (optional)</span><input value={custom.title} maxLength={120} onChange={(e) => setCustom({ ...custom, title: e.target.value })} placeholder="Internal tools" /></label>
        <label className="connector-field"><span>API token (optional)</span><input type="password" autoComplete="off" value={custom.token} onChange={(e) => setCustom({ ...custom, token: e.target.value })} placeholder="Only if the server needs one" /></label>
      </div>
      <p className="connector-help">V19 checks the server first, then the Agent can read through it. Changes wait for approval until you choose otherwise.</p>
      <div className="connector-actions"><button type="submit" className="btn-primary" disabled={busy !== null || !custom.url.trim()}>{busy === "custom" ? "Checking…" : "Add server"}</button></div>
    </form>}
    {issue && <div role="status" className="connector-issue"><p>{issue}</p><button type="button" className="btn-secondary btn-sm" onClick={() => void load()}>Retry</button></div>}
    {notice && <p role="status" className="connector-notice">{notice}</p>}
    <div ref={detailRef}>{current && detail(current)}{currentCustom && customDetail(currentCustom)}</div>
    {!compact && data && <div role="group" aria-label="Filter connectors" className="studio-category-chips">
      <button type="button" className="studio-category-chip" aria-pressed={!category && !onlyConnected} onClick={() => { setCategory(null); setOnlyConnected(false); }}>All <span className="studio-category-chip-count">{data.connectors.length}</span></button>
      <button type="button" className="studio-category-chip" aria-pressed={onlyConnected} onClick={() => { setOnlyConnected((v) => !v); setCategory(null); }}>Connected <span className="studio-category-chip-count">{connectedCount}</span></button>
      {CATEGORIES.map((cat) => { const n = data.connectors.filter((c) => c.category === cat.id).length; return n ? <button key={cat.id} type="button" className="studio-category-chip" aria-pressed={category === cat.id} onClick={() => { setCategory(cat.id); setOnlyConnected(false); }}>{cat.label} <span className="studio-category-chip-count">{n}</span></button> : null; })}
    </div>}
    {!data && !issue && <div className="connector-grid" aria-busy="true">{Array.from({ length: compact ? 6 : 9 }, (_, i) => <div key={i} className="connector-card connector-card-skeleton" />)}</div>}
    {data && shown.length === 0 && <p className="connector-empty"><Search size={14} aria-hidden /> No connector matches{q ? ` “${query.trim()}”` : ""}. {canManage ? "Add any hosted MCP server by its address." : "Ask an admin to add the service by its address."}</p>}
    {data && shown.length > 0 && <ul className="connector-grid" aria-label="Connectors">{shown.map((c) => <li key={c.id} className="connector-card" data-selected={selected?.kind === "catalog" && selected.id === c.id}>
      <button type="button" className="connector-card-main" onClick={() => select({ kind: "catalog", id: c.id })} aria-label={`${c.name}, ${stateText(c).label}, ${STATUS_LABEL[c.status]}`}>
        <span className="connector-card-title"><span className="connector-mark" aria-hidden>{c.name.slice(0, 1)}</span><span><strong title={c.name}>{c.name}</strong><span className="connector-card-byline"><small>{c.publisher}</small><span className="connector-badge" data-status={c.status}>{STATUS_LABEL[c.status]}</span></span></span></span>
        <span className="connector-card-summary">{c.summary}</span>
      </button>
      <div className="connector-card-foot">
        <span className="connector-state"><span className="connector-dot" data-state={stateText(c).state} aria-hidden />{stateText(c).label}{c.state === "connected" && activityLine(c.activity) ? ` · ${activityLine(c.activity)}` : c.state === "connected" && checkedAgo(c.lastCheck?.at, now) ? ` · ${checkedAgo(c.lastCheck?.at, now)}` : ""}</span>
        <span className="connector-card-action">{primaryAction(c)}</span>
      </div>
    </li>)}</ul>}
    {compact && data && visible.length > shown.length && onShowAll && <button type="button" className="connector-more" onClick={onShowAll}>Show all {visible.length} connectors</button>}
    {!compact && data && data.custom.length > 0 && <div className="connector-custom"><h3>Added by address</h3><ul className="connector-grid">{data.custom.map((s) => <li key={s.id} className="connector-card" data-selected={selected?.kind === "custom" && selected.id === s.id}>
      <button type="button" className="connector-card-main" onClick={() => select({ kind: "custom", id: s.id })}><span className="connector-card-title"><span className="connector-mark" aria-hidden>{s.title.slice(0, 1)}</span><span><strong>{s.title}</strong><small>{s.host}</small></span></span></button>
      <div className="connector-card-foot"><span className="connector-state"><span className="connector-dot" data-state={s.state} aria-hidden />{STATE_LABEL[s.state]}</span><span className="connector-card-action"><button type="button" className="btn-secondary btn-sm" onClick={() => select({ kind: "custom", id: s.id })}>Manage</button></span></div>
    </li>)}</ul></div>}
  </section>;
}
