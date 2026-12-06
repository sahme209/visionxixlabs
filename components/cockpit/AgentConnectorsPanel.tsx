"use client";

/**
 * Connectors in the cockpit (Apps & Skills → Connectors): every service the V19 Agent can use, with the
 * Agent rule an owner or admin sets per connector (Reads only by default, Ask every time, Allowed,
 * Blocked). Admins connect, disconnect and answer members' requests; members ask an admin to add one.
 * Same catalog, rules and audit as desktop Apps & Skills → Connectors, through /api/control/connectors.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CONNECTOR_CATEGORIES, CONNECTOR_MODE_OPTIONS, CONNECTOR_STATE_LABEL, CONNECTOR_STATUS_HELP, CONNECTOR_STATUS_LABEL, connectorErrorText,
  type ConnectorModeId, type ConnectorStateId, type ConnectorStatusId,
} from "@/lib/integrations/connectorMarketplace/connectorLabels";

type Connection = { kind: "remote"; url: string } | { kind: "native"; destination: string } | { kind: "local"; package: string; packageType: string; repositoryUrl?: string | null } | { kind: "via"; via: string };
type Connector = {
  id: string; name: string; publisher: string; category: string; status: ConnectorStatusId; auth: string; summary: string; connection: Connection;
  state: ConnectorStateId; mode: ConnectorModeId; serverId: string | null; toolCount: number; readOnlyToolCount: number;
  request: { at: string; note: string | null; byYou: boolean } | null;
};
type Custom = { id: string; key: string; title: string; host: string; state: ConnectorStateId; mode: ConnectorModeId; toolCount: number; readOnlyToolCount: number };
type Board = { connectors: Connector[]; custom: Custom[]; canManage: boolean };
type Reply = { ok: true; data: Record<string, unknown> } | { ok: false; error: string; message?: string };

const ENDPOINT = "/api/control/connectors";
const DOT: Record<string, string> = { connected: "bg-emerald-400", needs_reconnect: "bg-red-400", pending_sign_in: "bg-amber-400", blocked: "bg-zinc-500", not_connected: "bg-zinc-600", other: "bg-zinc-600" };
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
  const [onlyConnected, setOnlyConnected] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "green" | "red" | "muted" } | null>(null);
  const [token, setToken] = useState("");
  const [note, setNote] = useState("");
  const [custom, setCustom] = useState({ url: "", title: "", token: "" });
  const [addOpen, setAddOpen] = useState(false);
  const poll = useRef<number | null>(null);

  const load = useCallback(async () => {
    const r = await call();
    if (r.ok) { setBoard(r.data as unknown as Board); setIssue(null); return r.data as unknown as Board; }
    setIssue(connectorErrorText(r.error)); return null;
  }, []);
  useEffect(() => { void load(); return () => { if (poll.current) window.clearInterval(poll.current); }; }, [load]);

  const canManage = board?.canManage === true;
  const q = query.trim().toLowerCase();
  const rows = useMemo(() => (board?.connectors ?? []).filter((c) =>
    (!category || c.category === category) && (!onlyConnected || c.state === "connected") &&
    (!q || `${c.name} ${c.publisher} ${c.summary}`.toLowerCase().includes(q)),
  ).sort((a, b) => Number(b.state === "connected") - Number(a.state === "connected") || a.name.localeCompare(b.name)), [board, category, onlyConnected, q]);
  const requests = (board?.connectors ?? []).filter((c) => c.request && c.state !== "connected" && c.state !== "blocked");
  const connected = (board?.connectors ?? []).filter((c) => c.state === "connected").length + (board?.custom ?? []).filter((c) => c.state === "connected").length;

  function toggle(id: string) { setOpen((v) => (v === id ? null : id)); setToken(""); setNote(""); setNotice(null); }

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
      onChange={(e) => void act(`mode:${key}`, { action: "set_mode", key, mode: e.target.value }, `${name}: ${CONNECTOR_MODE_OPTIONS.find((m) => m.id === e.target.value)?.label}.`)}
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
      {conn.kind === "remote" && canManage && c.state !== "blocked" && <div className="flex flex-wrap items-end gap-2">
        <button type="button" className="cockpit-btn cockpit-btn-primary" disabled={busy !== null} onClick={() => void connect(c)}>{busy === c.id ? "Connecting…" : c.state === "connected" ? "Check again" : c.state === "not_connected" ? `Connect ${c.name}` : "Connect again"}</button>
        {c.serverId && c.state !== "not_connected" && <button type="button" className="cockpit-btn" disabled={busy !== null} onClick={() => void act(`dis:${c.id}`, { action: "disconnect", serverId: c.serverId }, `${c.name} disconnected and its saved sign-in deleted.`)}>Disconnect</button>}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (token.trim()) void connect(c, token.trim()); }}>
          <label className="text-xs text-zinc-400">Or an API token from {c.publisher}<input type="password" autoComplete="off" spellCheck={false} value={token} maxLength={4096} onChange={(e) => setToken(e.target.value)} placeholder="Paste token" className={field} /></label>
          <button type="submit" className="cockpit-btn" disabled={!token.trim() || busy !== null}>Connect with token</button>
        </form>
      </div>}
      {conn.kind === "remote" && canManage && <p className="text-xs text-zinc-500">Tokens are stored encrypted for this workspace and sent only to that server. Nobody can read them back.</p>}
      {conn.kind === "remote" && !canManage && c.state !== "connected" && c.state !== "blocked" && (c.request
        ? <p className="text-xs text-zinc-400">Requested {c.request.byYou ? "by you" : "by a teammate"} on {c.request.at.slice(0, 10)}. An owner or admin connects it.</p>
        : <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void act(`req:${c.id}`, { action: "request", connectorId: c.id, ...(note.trim() ? { note: note.trim() } : {}) }, "Sent. Your admins see the request here and in the desktop app."); }}>
          <label className="text-xs text-zinc-400">Why you need it (optional)<input value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} placeholder="e.g. for release reviews" className={field} /></label>
          <button type="submit" className="cockpit-btn cockpit-btn-primary" disabled={busy !== null}>Ask an admin</button>
        </form>)}
    </div>;
  }

  return <section aria-labelledby="connectors-heading" className="mt-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="connectors-heading" className="sr-only">Connectors</h2>
        <p className="max-w-2xl text-sm leading-6 text-zinc-400">Services the V19 Agent can use. {board ? `${connected} connected · ${board.connectors.length} available. ` : ""}{canManage ? "You decide what the Agent may do with each one;" : "Owners and admins decide what the Agent may do with each one;"} every call is in the audit log. The desktop app uses the same rules.</p>
      </div>
      {canManage && <button type="button" className="cockpit-btn" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>Add a server by address</button>}
    </div>

    {canManage && requests.length > 0 && <div role="status" className="mt-4 rounded-lg border border-white/10 bg-white/[0.03] px-4 py-3 text-[13px] text-zinc-200">
      <p className="font-medium">{requests.length} {requests.length === 1 ? "request" : "requests"} from your team</p>
      <ul className="mt-1 space-y-1">{requests.map((c) => <li key={c.id}><button type="button" className="underline underline-offset-2" onClick={() => { setOpen(c.id); setQuery(""); setCategory(""); setOnlyConnected(false); }}>{c.name}</button>{c.request?.note ? <span className="text-zinc-400"> · “{c.request.note}”</span> : null}</li>)}</ul>
    </div>}

    {addOpen && canManage && <form aria-label="Add a server by address" className="mt-4 grid gap-3 rounded-lg border border-white/10 p-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); void act("custom", { action: "connect_custom", url: custom.url.trim(), ...(custom.title.trim() ? { title: custom.title.trim() } : {}), ...(custom.token.trim() ? { token: custom.token.trim() } : {}) }, "Server added.").then((d) => { if (d && d.status !== "token_required") { setCustom({ url: "", title: "", token: "" }); setAddOpen(false); } }); }}>
      <label className="text-xs text-zinc-400">Server address<input type="url" required value={custom.url} onChange={(e) => setCustom({ ...custom, url: e.target.value })} placeholder="https://mcp.example.com/mcp" className={field} /></label>
      <label className="text-xs text-zinc-400">Name (optional)<input value={custom.title} maxLength={120} onChange={(e) => setCustom({ ...custom, title: e.target.value })} placeholder="Internal tools" className={field} /></label>
      <label className="text-xs text-zinc-400">API token (optional)<input type="password" autoComplete="off" value={custom.token} onChange={(e) => setCustom({ ...custom, token: e.target.value })} placeholder="Only if the server needs one" className={field} /></label>
      <p className="text-xs text-zinc-500 sm:col-span-2">Any hosted MCP server over https. V19 checks it first; changes wait for approval until you choose otherwise.</p>
      <div className="sm:text-right"><button type="submit" className="cockpit-btn cockpit-btn-primary" disabled={busy !== null || !custom.url.trim()}>{busy === "custom" ? "Checking…" : "Add server"}</button></div>
    </form>}

    {notice && <p role="status" className="mt-4 flex items-center gap-2 text-[13px] text-zinc-200"><span aria-hidden className={`h-2 w-2 rounded-full ${notice.tone === "green" ? "bg-emerald-400" : notice.tone === "red" ? "bg-red-400" : "bg-zinc-500"}`} />{notice.text}</p>}
    {issue && <p role="status" className="cockpit-empty mt-4" data-tone="amber">{issue} <button type="button" className="underline underline-offset-2" onClick={() => void load()}>Try again</button></p>}

    {board && <div className="mt-4 flex flex-wrap items-center gap-2">
      <input aria-label="Search connectors" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search connectors…" className="min-h-8 w-56 rounded-md border border-white/10 bg-black/30 px-3 text-[13px] text-zinc-100" />
      <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="min-h-8 rounded-md border border-white/10 bg-black/30 px-2 text-[13px] text-zinc-100">
        <option value="">All categories</option>
        {CONNECTOR_CATEGORIES.map((cat) => <option key={cat.id} value={cat.id}>{cat.label}</option>)}
      </select>
      <label className="flex items-center gap-2 text-[13px] text-zinc-300"><input type="checkbox" checked={onlyConnected} onChange={(e) => setOnlyConnected(e.target.checked)} /> Connected only</label>
      <span className="ml-auto text-xs text-zinc-500">{rows.length} shown</span>
    </div>}

    {!board && !issue && <p role="status" className="craft-loading mt-4">Loading connectors…</p>}
    {board && rows.length === 0 && <p className="cockpit-empty mt-4">No connector matches{q ? ` “${query.trim()}”` : ""}.{canManage ? " Add any hosted MCP server by its address." : " Ask an admin to add the service by its address."}</p>}
    {board && rows.length > 0 && <table className="mt-3 w-full text-left text-[13px]">
      <thead className="text-xs text-zinc-500"><tr><th className="py-2 font-normal">Connector</th><th className="font-normal">Label</th><th className="font-normal">Connection</th><th className="font-normal">What the Agent may do</th><th className="sr-only">Details</th></tr></thead>
      <tbody className="divide-y divide-white/[0.07]">{rows.map((c) => {
        const st = stateOf(c);
        const hasRule = c.connection.kind === "remote" || c.connection.kind === "via";
        return [
          <tr key={c.id}>
            <td className="py-2"><span className="text-zinc-100">{c.name}</span>{c.publisher !== c.name && <span className="block text-xs text-zinc-500">{c.publisher}</span>}</td>
            <td className="text-zinc-400" title={CONNECTOR_STATUS_HELP[c.status]}>{CONNECTOR_STATUS_LABEL[c.status]}</td>
            <td><span className="inline-flex items-center gap-2 text-zinc-300"><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[st.tone] ?? DOT.other}`} />{st.label}</span>{c.request && c.state !== "connected" && <span className="block text-xs text-zinc-500">Requested</span>}</td>
            <td>{hasRule ? modeSelect(c.id, c.mode, c.name) : <span className="text-zinc-500">Not needed</span>}</td>
            <td className="text-right"><button type="button" className="cockpit-btn cockpit-btn-sm" aria-expanded={open === c.id} aria-label={`${open === c.id ? "Hide" : "Show"} ${c.name} details`} onClick={() => toggle(c.id)}>{open === c.id ? "Hide" : c.state === "connected" || !canManage || c.connection.kind !== "remote" ? "Details" : "Connect"}</button></td>
          </tr>,
          open === c.id ? <tr key={`${c.id}-detail`}><td colSpan={5} className="pb-3">{details(c)}</td></tr> : null,
        ];
      })}</tbody>
    </table>}

    {board && board.custom.length > 0 && <div className="mt-6">
      <h3 className="text-sm font-medium">Added by address</h3>
      <table className="mt-2 w-full text-left text-[13px]"><tbody className="divide-y divide-white/[0.07]">{board.custom.map((s) => <tr key={s.id}>
        <td className="py-2"><span className="text-zinc-100">{s.title}</span><span className="block text-xs text-zinc-500">{s.host} · {s.toolCount} tools ({s.readOnlyToolCount} read-only)</span></td>
        <td><span className="inline-flex items-center gap-2 text-zinc-300"><span aria-hidden className={`h-2 w-2 rounded-full ${DOT[s.state] ?? DOT.other}`} />{CONNECTOR_STATE_LABEL[s.state]}</span></td>
        <td>{modeSelect(s.key, s.mode, s.title)}</td>
        <td className="text-right">{canManage && <button type="button" className="cockpit-btn cockpit-btn-sm" disabled={busy !== null} onClick={() => void act(`dis:${s.id}`, { action: "disconnect", serverId: s.id }, `${s.title} removed.`)}>Remove</button>}</td>
      </tr>)}</tbody></table>
    </div>}
  </section>;
}
