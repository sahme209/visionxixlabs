"use client";

/**
 * Connectors in the cockpit (Apps & Skills → Connectors): every service the V19 Agent can use, with the
 * Agent rule an owner or admin sets per connector (Reads only by default, Ask every time, Allowed,
 * Blocked). Admins connect, disconnect and answer members' requests; members ask an admin to add one.
 * Same catalog, rules and audit as desktop Apps & Skills → Connectors, through /api/control/connectors.
 *
 * Layout, top to bottom: what needs a person now (broken connections, unfinished sign-ins, team
 * requests, each with its one button), the connectors in use with when V19 last confirmed them, then
 * everything else to add. Rule changes show at once and roll back if the server refuses. Each connected
 * server's details list its tools with a three-way switch (On follows the connector's rule, Ask makes
 * every call wait for a person, Off stops the Agent calling it) and the Agent's last week of calls
 * through it: which tool, when, whether a person approved it first, and why a call failed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CONNECTOR_CATEGORIES, CONNECTOR_MODE_OPTIONS, CONNECTOR_STATE_LABEL, CONNECTOR_STATUS_HELP, CONNECTOR_STATUS_LABEL, TOOL_RULE_OPTIONS, connectorErrorText,
  type ConnectorModeId, type ConnectorStateId, type ConnectorStatusId, type ToolRuleId, type ToolView,
} from "@/lib/integrations/connectorMarketplace/connectorLabels";
import { checkedAgo, connectorAttention, type AttentionItem } from "@/lib/integrations/connectorMarketplace/connectorAttention";
import { activityLine, agoShort, type ConnectorActivity } from "@/lib/integrations/connectorMarketplace/connectorActivity";

type Connection = { kind: "remote"; url: string } | { kind: "native"; destination: string } | { kind: "local"; package: string; packageType: string; repositoryUrl?: string | null } | { kind: "via"; via: string };
type LastCheck = { at: string | null; outcome: string | null; detail: string | null } | null;
type Connector = {
  id: string; name: string; publisher: string; category: string; status: ConnectorStatusId; auth: string; summary: string; connection: Connection;
  state: ConnectorStateId; mode: ConnectorModeId; serverId: string | null; toolCount: number; readOnlyToolCount: number;
  lastCheck?: LastCheck; tools?: ToolView[]; activity?: ConnectorActivity | null; request: { at: string; note: string | null; byYou: boolean } | null;
  declined?: { at: string; note: string | null; byYou: boolean } | null;
};
type Custom = { id: string; key: string; title: string; host: string; state: ConnectorStateId; mode: ConnectorModeId; toolCount: number; readOnlyToolCount: number; lastCheck?: LastCheck; tools?: ToolView[]; activity?: ConnectorActivity | null };
type Board = { connectors: Connector[]; custom: Custom[]; canManage: boolean };
type Reply = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; message?: string };

const ENDPOINT = "/api/control/connectors";
const TONE_DOT: Record<AttentionItem["tone"], string> = { urgent: "bg-red-400", waiting: "bg-zinc-300", info: "bg-zinc-600" };
const DOT: Record<string, string> = { connected: "bg-emerald-400", needs_reconnect: "bg-red-400", pending_sign_in: "bg-amber-400", blocked: "bg-zinc-500", not_connected: "bg-zinc-600", other: "bg-zinc-600" };
/** " · 2 ask · 1 off" when an admin changed some tools, else nothing. */
function ruleNote(tools: readonly ToolView[] = []): string {
  const ask = tools.filter((t) => t.rule === "ask").length, off = tools.filter((t) => t.rule === "off").length;
  return `${ask ? ` · ${ask} ask` : ""}${off ? ` · ${off} off` : ""}`;
}
const field = "mt-1 block w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100 focus-visible:outline-2 focus-visible:outline-zinc-300";

async function call(body?: object): Promise<Reply> {
  const res = await fetch(ENDPOINT, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" } : { cache: "no-store" }).catch(() => null);
  return ((await res?.json().catch(() => null)) as Reply | null) ?? { ok: false, error: "connectors_unavailable" };
}

/** What a row says about its connection, including entries that have no connection of their own. */
function stateOf(c: Connector): { tone: string; label: string } {
  if (c.state === "blocked") return { tone: "blocked", label: CONNECTOR_STATE_LABEL.blocked };
  if (c.connection.kind === "native") return { tone: "other", label: "Built into V19" };
  if (c.connection.kind === "local") return { tone: "other", label: "Runs on a person's computer" };
  if (c.connection.kind === "via") return { tone: "other", label: "Through another connector" };
  return { tone: c.state, label: CONNECTOR_STATE_LABEL[c.state] };
}

export function AgentConnectorsPanel() {
  const [board, setBoard] = useState<Board | null>(null);
  const [issue, setIssue] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "green" | "red" | "muted" } | null>(null);
  const [token, setToken] = useState("");
  const [note, setNote] = useState("");
  const [custom, setCustom] = useState({ url: "", title: "", token: "" });
  const [addOpen, setAddOpen] = useState(false);
  const [declining, setDeclining] = useState<string | null>(null);
  const [declineNote, setDeclineNote] = useState("");
  const poll = useRef<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);

  const load = useCallback(async () => {
    const r = await call();
    if (r.ok) { setBoard(r.data as unknown as Board); setIssue(null); return r.data as unknown as Board; }
    setIssue(connectorErrorText(r.error)); return null;
  }, []);
  useEffect(() => { void load(); return () => { if (poll.current) window.clearInterval(poll.current); }; }, [load]);

  const canManage = board?.canManage === true;
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => (board?.connectors ?? []).filter((c) =>
    (!category || c.category === category) && (!q || `${c.name} ${c.publisher} ${c.summary}`.toLowerCase().includes(q)),
  ).sort((a, b) => a.name.localeCompare(b.name)), [board, category, q]);
  const inUse = matches.filter((c) => c.state === "connected");
  const others = matches.filter((c) => c.state !== "connected");
  const attention = useMemo(() => board ? connectorAttention({ connectors: board.connectors, custom: board.custom, canManage: board.canManage }) : [], [board]);
  const connected = (board?.connectors ?? []).filter((c) => c.state === "connected").length + (board?.custom ?? []).filter((c) => c.state === "connected").length;

  function toggle(id: string) { setOpen((v) => (v === id ? null : id)); setToken(""); setNote(""); setNotice(null); }
  function show(id: string) { setOpen(id); setQuery(""); setCategory(""); setToken(""); setNote(""); window.setTimeout(() => document.getElementById(`connector-${id}`)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), 0); }

  /** Changes the rule on screen at once; the reload after the call puts back the server's answer. */
  function setMode(key: string, mode: ConnectorModeId, name: string) {
    setBoard((b) => b && { ...b, connectors: b.connectors.map((c) => (c.id === key ? { ...c, mode } : c)), custom: b.custom.map((c) => (c.key === key ? { ...c, mode } : c)) });
    void act(`mode:${key}`, { action: "set_mode", key, mode }, `${name}: ${CONNECTOR_MODE_OPTIONS.find((m) => m.id === mode)?.label}.`);
  }

  /** One tool's rule, shown at once; the reload after the call puts back the server's answer. */
  function setToolRule(serverId: string, tool: string, rule: ToolRuleId, name: string) {
    const patch = (tools?: ToolView[]) => tools?.map((t) => (t.name === tool ? { ...t, rule } : t));
    setBoard((b) => b && { ...b, connectors: b.connectors.map((c) => (c.serverId === serverId ? { ...c, tools: patch(c.tools) } : c)), custom: b.custom.map((c) => (c.id === serverId ? { ...c, tools: patch(c.tools) } : c)) });
    void act(`tool:${serverId}:${tool}`, { action: "tool_rule", serverId, tool, rule }, `${name} · ${tool}: ${TOOL_RULE_OPTIONS.find((o) => o.id === rule)?.label}.`);
  }

  function toolList(serverId: string, name: string, tools: readonly ToolView[] = []) {
    if (!tools.length) return null;
    return <div>
      <p className="text-xs text-zinc-400">Tools · <span className="text-zinc-500">On follows the rule above, Ask waits for a person every time, Off stops the Agent calling it.</span></p>
      <ul aria-label={`${name} tools`} className="mt-2 grid gap-1 sm:grid-cols-2">{tools.map((t) => <li key={t.name} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-white/[0.03]">
        <code className={`min-w-0 flex-1 truncate text-[12px] ${t.rule === "off" ? "text-zinc-500 line-through" : "text-zinc-200"}`} title={t.name}>{t.name}</code>
        {t.readOnly && <span className="text-[11px] text-zinc-500">reads</span>}
        {canManage
          ? <span role="radiogroup" aria-label={`${t.name} rule`} className="inline-flex overflow-hidden rounded-md border border-white/10">{TOOL_RULE_OPTIONS.map((o) =>
            <button key={o.id} type="button" role="radio" aria-checked={t.rule === o.id} title={o.help} disabled={busy !== null && busy.startsWith(`tool:${serverId}:${t.name}`)}
              onClick={() => { if (t.rule !== o.id) setToolRule(serverId, t.name, o.id, name); }}
              className={`px-2 py-0.5 text-[11px] ${t.rule === o.id ? "bg-white/15 text-zinc-50" : "text-zinc-400 hover:text-zinc-200"}`}>{o.label}</button>)}</span>
          : <span className="text-[11px] text-zinc-400" title={TOOL_RULE_OPTIONS.find((o) => o.id === t.rule)?.help}>{TOOL_RULE_OPTIONS.find((o) => o.id === t.rule)?.label}</span>}
      </li>)}</ul>
    </div>;
  }

  function activityList(name: string, a: ConnectorActivity | null | undefined) {
    if (!a || a.recent.length === 0) return <p className="text-xs text-zinc-500">The Agent hasn&apos;t called {name} in the last 7 days.</p>;
    return <div>
      <p className="text-xs text-zinc-400">Agent activity · <span className="text-zinc-500">{activityLine(a)}{a.approved ? ` · ${a.approved} approved by a person` : ""}</span></p>
      <ul aria-label={`${name} recent calls`} className="mt-2 grid gap-1">{a.recent.map((e, i) => <li key={`${e.at}-${i}`} className="flex flex-wrap items-center gap-2 text-xs">
        <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${e.ok ? "bg-emerald-400" : "bg-red-400"}`} />
        <code className="text-[12px] text-zinc-200">{e.tool}</code>
        <span className="text-zinc-500">{e.ok ? "worked" : e.reason ?? "failed"}{e.approvedByPerson ? " · approved by a person" : ""}</span>
        <span className="ml-auto text-zinc-500">{agoShort(e.at, now)}</span>
      </li>)}</ul>
    </div>;
  }

  function watchSignIn(id: string) {
    if (poll.current) window.clearInterval(poll.current);
    const started = Date.now();
    poll.current = window.setInterval(async () => {
      const next = await load();
      const state = next?.connectors.find((c) => c.id === id)?.state;
      if ((state && state !== "pending_sign_in") || Date.now() - started > 180_000) {
        if (poll.current) window.clearInterval(poll.current); poll.current = null;
        setNotice(state === "connected" ? { text: "Connected. The Agent can use it within the rule you set.", tone: "green" } : { text: "Sign-in didn't finish. Press Connect to try again.", tone: "muted" });
      }
    }, 3000);
  }

  async function act(key: string, body: object, done: string) {
    setBusy(key); setNotice(null);
    const r = await call(body);
    setBusy(null);
    if (!r.ok) { setNotice({ text: r.message ?? connectorErrorText(r.error), tone: "red" }); await load(); return null; }
    const data = r.data as { status?: string; authorizationUrl?: string; detail?: string; tools?: number; readOnlyTools?: number };
    if (data.status === "sign_in" && data.authorizationUrl) {
      window.open(data.authorizationUrl, "_blank", "noopener,noreferrer");
      setNotice({ text: "Finish the sign-in in the new tab. This page updates when it's done.", tone: "muted" });
    } else if (data.status === "token_required") setNotice({ text: data.detail ?? "This service needs an API token.", tone: "muted" });
    else if (data.status === "connected") { setToken(""); setNotice({ text: `Connected · ${data.tools ?? 0} tools (${data.readOnlyTools ?? 0} read-only).`, tone: "green" }); }
    else setNotice({ text: done, tone: "green" });
    await load();
    return data;
  }

  async function connect(c: Connector, withToken?: string) {
    const data = await act(c.id, { action: "connect", connectorId: c.id, ...(withToken ? { token: withToken } : {}) }, `${c.name} connected.`);
    if (data?.status === "sign_in") watchSignIn(c.id);
  }

  function modeSelect(key: string, mode: ConnectorModeId, name: string) {
    const help = CONNECTOR_MODE_OPTIONS.find((m) => m.id === mode)?.help;
    if (!canManage) return <span title={help}>{CONNECTOR_MODE_OPTIONS.find((m) => m.id === mode)?.label}</span>;
    return <select aria-label={`What the Agent may do with ${name}`} title={help} value={mode} disabled={busy !== null}
      onChange={(e) => setMode(key, e.target.value as ConnectorModeId, name)}
      className="rounded-md border border-white/10 bg-black/30 px-2 py-1 text-[13px] text-zinc-100">
      {CONNECTOR_MODE_OPTIONS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
    </select>;
  }

  function details(c: Connector) {
    const conn = c.connection;
    const via = conn.kind === "via" ? board?.connectors.find((x) => x.id === conn.via) : null;
    return <div className="grid gap-3 rounded-lg border border-white/8 bg-white/[0.02] p-4 text-[13px] text-zinc-300">
      <p>{c.summary}</p>
      <p className="text-xs text-zinc-500">{CONNECTOR_STATUS_HELP[c.status]}</p>
      {conn.kind === "remote" && <p className="text-xs text-zinc-500">Server {(() => { try { return new URL(conn.url).host; } catch { return conn.url; } })()}{c.state === "connected" ? ` · ${c.toolCount} tools (${c.readOnlyToolCount} read-only)` : ""}</p>}
      {conn.kind === "via" && <p className="text-xs text-zinc-400">{c.name} has no official server of its own yet. {via?.state === "connected" ? `Turn on the ${c.name} actions in ${via.name} and the Agent can use them.` : `Connect ${via?.name ?? conn.via} first, then turn on the ${c.name} actions there.`}</p>}
      {conn.kind === "local" && <p className="text-xs text-zinc-400">Runs on a person's own computer ({conn.packageType}: <code>{conn.package}</code>), so the cloud Agent can't use it yet.</p>}
      {conn.kind === "native" && <p className="text-xs text-zinc-400">Built into V19. Set it up under <a className="underline underline-offset-2" href={conn.destination === "apps" ? "/control/plugins" : "/control/integrations"}>{conn.destination === "apps" ? "Apps & Skills" : "Integrations"}</a>.</p>}
      {conn.kind === "remote" && c.state === "connected" && activityList(c.name, c.activity)}
      {conn.kind === "remote" && c.state === "connected" && c.serverId && toolList(c.serverId, c.name, c.tools)}
      {conn.kind === "remote" && canManage && c.state !== "blocked" && <div className="flex flex-wrap items-end gap-2">
        <button type="button" className="cockpit-btn cockpit-btn-primary" disabled={busy !== null} onClick={() => void connect(c)}>{busy === c.id ? "Connecting…" : c.state === "connected" ? "Check again" : c.state === "not_connected" ? `Connect ${c.name}` : "Connect again"}</button>
        {c.serverId && c.state !== "not_connected" && <button type="button" className="cockpit-btn" disabled={busy !== null} onClick={() => void act(`dis:${c.id}`, { action: "disconnect", serverId: c.serverId }, `${c.name} disconnected and its saved sign-in deleted.`)}>Disconnect</button>}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (token.trim()) void connect(c, token.trim()); }}>
          <label className="text-xs text-zinc-400">Or an API token from {c.publisher}<input type="password" autoComplete="off" spellCheck={false} value={token} maxLength={4096} onChange={(e) => setToken(e.target.value)} placeholder="Paste token" className={field} /></label>
          <button type="submit" className="cockpit-btn" disabled={!token.trim() || busy !== null}>Connect with token</button>
        </form>
      </div>}
      {conn.kind === "remote" && canManage && <p className="text-xs text-zinc-500">Tokens are stored encrypted for this workspace and sent only to that server. Nobody can read them back.</p>}
      {conn.kind === "remote" && !canManage && !c.request && c.declined?.byYou && c.state === "not_connected" && <p className="text-xs text-zinc-400">An admin declined your request on {c.declined.at.slice(0, 10)}{c.declined.note ? `: “${c.declined.note}”` : "."} You can ask again below.</p>}
      {conn.kind === "remote" && canManage && c.request && c.state === "not_connected" && (declining === c.id ? declineForm(c.id, c.name) : <p className="text-xs text-zinc-400">{c.request.byYou ? "You" : "A teammate"} asked for it on {c.request.at.slice(0, 10)}{c.request.note ? `: “${c.request.note}”` : "."} <button type="button" className="underline underline-offset-2" onClick={() => { setDeclining(c.id); setDeclineNote(""); }}>Decline request</button></p>)}
      {conn.kind === "remote" && !canManage && c.state !== "connected" && c.state !== "blocked" && (c.request
        ? <p className="text-xs text-zinc-400">Requested {c.request.byYou ? "by you" : "by a teammate"} on {c.request.at.slice(0, 10)}. An owner or admin connects it.</p>
        : <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(`req:${c.id}`, { action: "request", connectorId: c.id, ...(note.trim() ? { note: note.trim() } : {}) }, "Sent. Your admins see the request here and in the desktop app."); }}>
          <label className="text-xs text-zinc-400">Why you need it (optional)<input value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} placeholder="e.g. for release reviews" className={field} /></label>
          <button type="submit" className="cockpit-btn cockpit-btn-primary" disabled={busy !== null}>Ask an admin</button>
        </form>)}
    </div>;
  }

  function decline(id: string, name: string) {
    void act(`decline:${id}`, { action: "decline", connectorId: id, ...(declineNote.trim() ? { note: declineNote.trim() } : {}) }, `Request for ${name} declined. The person who asked gets an email.`).then(() => { setDeclining(null); setDeclineNote(""); });
  }

  function declineForm(id: string, name: string) {
    return <form className="flex w-full flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); decline(id, name); }}>
      <label className="min-w-[14rem] flex-1 text-xs text-zinc-400">Note for the person who asked (optional)<input autoFocus value={declineNote} maxLength={280} onChange={(e) => setDeclineNote(e.target.value)} placeholder="e.g. we use Jira for this" className={field} /></label>
      <button type="submit" className="cockpit-btn cockpit-btn-sm" disabled={busy !== null}>{busy === `decline:${id}` ? "Declining…" : "Decline request"}</button>
      <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => { setDeclining(null); setDeclineNote(""); }}>Cancel</button>
    </form>;
  }

  function attentionButton(item: AttentionItem) {
    if (!item.action) return null;
    if (item.secondary && declining === item.id) return null;
    const second = item.secondary ? <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy !== null} onClick={() => { setDeclining(item.id); setDeclineNote(""); }}>{item.secondary.label}</button> : null;
    const c = item.custom ? null : board?.connectors.find((x) => x.id === item.id);
    if (item.action.kind === "open" || !c) return <button type="button" className="cockpit-btn cockpit-btn-sm" onClick={() => show(item.custom ? `custom-${item.id}` : item.id)}>{item.action.label}</button>;
    return <span className="flex items-center gap-2">{second}<button type="button" className="cockpit-btn cockpit-btn-primary cockpit-btn-sm" disabled={busy !== null} onClick={() => { show(c.id); void connect(c); }}>{busy === c.id ? "Connecting…" : item.action.label}</button></span>;
  }

  function card(c: Connector) {
    const st = stateOf(c);
    const hasRule = c.connection.kind === "remote" || c.connection.kind === "via";
    const fresh = c.state === "connected" ? checkedAgo(c.lastCheck?.at, now) : null;
    const isOpen = open === c.id;
    return [
      <li key={c.id} id={`connector-${c.id}`} data-open={isOpen} className="flex min-w-0 flex-col gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4 transition-colors data-[open=true]:border-white/25">
        <div className="flex items-start gap-3">
          <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/5 text-[13px] font-medium text-zinc-200">{c.name.slice(0, 1)}</span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[13px] font-medium text-zinc-100">{c.name}</h3>
            <p className="truncate text-xs text-zinc-500">{c.publisher !== c.name ? `${c.publisher} · ` : ""}<span title={CONNECTOR_STATUS_HELP[c.status]}>{CONNECTOR_STATUS_LABEL[c.status]}</span></p>
          </div>
        </div>
        {c.state === "connected"
          ? <p className="text-xs text-zinc-400">{activityLine(c.activity) ?? `${c.toolCount} tools · ${c.readOnlyToolCount} read-only`}{ruleNote(c.tools)}{fresh ? ` · ${fresh}` : ""}</p>
          : <p className="line-clamp-2 text-xs leading-5 text-zinc-400">{c.summary}</p>}
        <div className="mt-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-xs text-zinc-300"><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[st.tone] ?? DOT.other}`} />{st.label}{c.request && c.state !== "connected" ? " · Requested" : ""}</span>
          <span className="ml-auto flex items-center gap-2">
            {c.state === "connected" && hasRule && modeSelect(c.id, c.mode, c.name)}
            <button type="button" className="cockpit-btn cockpit-btn-sm" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} ${c.name} details`} onClick={() => toggle(c.id)}>{isOpen ? "Hide" : c.state === "connected" || !canManage || c.connection.kind !== "remote" ? "Details" : "Connect"}</button>
          </span>
        </div>
      </li>,
      isOpen ? <li key={`${c.id}-detail`} className="col-span-full">{details(c)}</li> : null,
    ];
  }

  const grid = "mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3";

  return <section aria-labelledby="connectors-heading" className="mt-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="connectors-heading" className="sr-only">Connectors</h2>
        <p className="max-w-2xl text-sm leading-6 text-zinc-400">Services the V19 Agent can use. {board ? `${connected} connected · ${board.connectors.length} available. ` : ""}{canManage ? "You decide what the Agent may do with each one;" : "Owners and admins decide what the Agent may do with each one;"} every call is in the audit log. The desktop app uses the same rules.</p>
      </div>
      {canManage && <button type="button" className="cockpit-btn" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>Add a server by address</button>}
    </div>

    {board && attention.length > 0 && <section aria-labelledby="connectors-attention" className="mt-4 rounded-xl border border-white/10 bg-white/[0.03]">
      <h3 id="connectors-attention" className="px-4 pt-3 text-[13px] font-medium text-zinc-100">Needs you <span className="text-zinc-500">· {attention.length}</span></h3>
      <ul className="divide-y divide-white/[0.06]">{attention.map((item) => <li key={item.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
        <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${TONE_DOT[item.tone]}`} />
        <div className="min-w-0 flex-1"><p className="text-[13px] text-zinc-100">{item.title}</p><p className="text-xs leading-5 text-zinc-400">{item.reason}</p></div>
        {attentionButton(item)}
        {item.secondary && declining === item.id && declineForm(item.id, board?.connectors.find((x) => x.id === item.id)?.name ?? item.id)}
      </li>)}</ul>
    </section>}
    {board && attention.length === 0 && connected > 0 && <p className="mt-4 flex items-center gap-2 text-[13px] text-zinc-400"><span aria-hidden className="h-2 w-2 rounded-full bg-emerald-400" />Nothing needs you. Every connection passed its last check.</p>}

    {addOpen && canManage && <form aria-label="Add a server by address" className="mt-4 grid gap-3 rounded-lg border border-white/10 p-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act("custom", { action: "connect_custom", url: custom.url.trim(), ...(custom.title.trim() ? { title: custom.title.trim() } : {}), ...(custom.token.trim() ? { token: custom.token.trim() } : {}) }, "Server added.").then((d) => { if (d && d.status !== "token_required") { setCustom({ url: "", title: "", token: "" }); setAddOpen(false); } }); }}>
      <label className="text-xs text-zinc-400">Server address<input type="url" required value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} placeholder="https://mcp.example.com/mcp" className={field} /></label>
      <label className="text-xs text-zinc-400">Name (optional)<input value={custom.title} maxLength={120} onChange={(e) => setCustom({ ...custom, title: e.target.value })} placeholder="Internal tools" className={field} /></label>
      <label className="text-xs text-zinc-400">API token (optional)<input type="password" autoComplete="off" value={custom.token} onChange={(e) => setCustom({ ...custom, token: e.target.value })} placeholder="Only if the server needs one" className={field} /></label>
      <p className="text-xs text-zinc-500 sm:col-span-2">Any hosted MCP server over https. V19 checks it first; changes wait for approval until you choose otherwise.</p>
      <div className="sm:text-right"><button type="submit" className="cockpit-btn cockpit-btn-primary" disabled={busy !== null || !custom.url.trim()}>{busy === "custom" ? "Checking…" : "Add server"}</button></div>
    </form>}

    {notice && <p role="status" className="mt-4 flex items-center gap-2 text-[13px] text-zinc-200"><span aria-hidden className={`h-2 w-2 rounded-full ${notice.tone === "green" ? "bg-emerald-400" : notice.tone === "red" ? "bg-red-400" : "bg-zinc-500"}`} />{notice.text}</p>}
    {issue && <p role="status" className="cockpit-empty mt-4" data-tone="amber">{issue} <button type="button" className="underline underline-offset-2" onClick={() => void load()}>Try again</button></p>}

    {board && <div className="mt-6 flex flex-wrap items-center gap-2">
      <input aria-label="Search connectors" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search connectors…" className="min-h-8 w-56 rounded-md border border-white/10 bg-black/30 px-3 text-[13px] text-zinc-100" />
      <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="min-h-8 rounded-md border border-white/10 bg-black/30 px-2 text-[13px] text-zinc-100">
        <option value="">All categories</option>
        {CONNECTOR_CATEGORIES.map((cat) => <option key={cat.id} value={cat.id}>{cat.label}</option>)}
      </select>
      <span className="ml-auto text-xs text-zinc-500">{matches.length} shown</span>
    </div>}

    {!board && !issue && <p role="status" className="craft-loading mt-4">Loading connectors…</p>}
    {board && matches.length === 0 && <p className="cockpit-empty mt-4">No connector matches{q ? ` “${query.trim()}”` : ""}.{canManage ? " Add any hosted MCP server by its address." : " Ask an admin to add the service by its address."}</p>}

    {board && inUse.length > 0 && <section aria-labelledby="connectors-in-use" className="mt-5">
      <h3 id="connectors-in-use" className="text-sm font-medium">In use <span className="text-zinc-500">· {inUse.length}</span></h3>
      <ul className={grid} aria-label="Connectors in use">{inUse.map(card)}</ul>
    </section>}

    {board && board.custom.length > 0 && <section aria-labelledby="connectors-custom" className="mt-6">
      <h3 id="connectors-custom" className="text-sm font-medium">Added by address</h3>
      <ul className={grid}>{board.custom.flatMap((s) => { const fresh = s.state === "connected" ? checkedAgo(s.lastCheck?.at, now) : null; const isOpen = open === `custom-${s.id}`; return [<li key={s.id} id={`connector-custom-${s.id}`} data-open={isOpen} className="flex min-w-0 flex-col gap-3 rounded-xl border border-white/8 bg-white/[0.02] p-4 data-[open=true]:border-white/25">
        <div className="min-w-0"><h4 className="truncate text-[13px] font-medium text-zinc-100">{s.title}</h4><p className="truncate text-xs text-zinc-500">{s.host}</p></div>
        <p className="text-xs text-zinc-400">{s.toolCount} tools · {s.readOnlyToolCount} read-only{ruleNote(s.tools)}{fresh ? ` · ${fresh}` : ""}</p>
        <div className="mt-auto flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2 text-xs text-zinc-300"><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[s.state] ?? DOT.other}`} />{CONNECTOR_STATE_LABEL[s.state]}</span>
          <span className="ml-auto flex items-center gap-2">{modeSelect(s.key, s.mode, s.title)}{((s.tools?.length ?? 0) > 0 || s.activity) && <button type="button" className="cockpit-btn cockpit-btn-sm" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} ${s.title} details`} onClick={() => toggle(`custom-${s.id}`)}>{isOpen ? "Hide" : "Details"}</button>}{canManage && <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy !== null} onClick={() => void act(`dis:${s.id}`, { action: "disconnect", serverId: s.id }, `${s.title} removed.`)}>Remove</button>}</span>
        </div>
      </li>, isOpen ? <li key={`${s.id}-tools`} className="col-span-full grid gap-3 rounded-lg border border-white/8 bg-white/[0.02] p-4 text-[13px]">{activityList(s.title, s.activity)}{toolList(s.id, s.title, s.tools)}</li> : null]; })}</ul>
    </section>}

    {board && others.length > 0 && <section aria-labelledby="connectors-more" className="mt-6">
      <h3 id="connectors-more" className="text-sm font-medium">{inUse.length > 0 ? "Add more" : "Available"} <span className="text-zinc-500">· {others.length}</span></h3>
      <ul className={grid} aria-label="Connectors to add">{others.map(card)}</ul>
    </section>}
  </section>;
}
