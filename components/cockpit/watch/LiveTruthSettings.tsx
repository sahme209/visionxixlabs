"use client";

/**
 * Cockpit Watch → Live truth. Per V19 Watch service: the version address V19 reads to learn which commit the service
 * is really serving, the latest answer next to the commit V19 deployed, and "Check now". Roles that may apply changes
 * set or remove the address (POST /api/control/live-truth, audited live_truth.*).
 */
import { useCallback, useEffect, useState } from "react";
import { LIVE_TRUTH_LABEL, type LiveTruthRowJson, type LiveTruthVerdict } from "@/lib/watch/liveTruth";

type Data = { canManage: boolean; services: LiveTruthRowJson[] };
const DOT: Record<LiveTruthVerdict, string> = { matches: "bg-emerald-400", serving_previous: "bg-rose-400", serving_other: "bg-zinc-200", not_known: "bg-zinc-500" };
const ERRORS: Record<string, string> = {
  url_invalid: "Use an https:// address on a public host (no localhost or private addresses, no username or password, standard port).",
  header_invalid: "A header name is letters, digits and dashes, up to 64.",
  read_recently: "Checked less than a minute ago. Try again shortly.",
  no_source: "Set a version address first.",
  forbidden_role: "Your role can't change Live truth.",
  not_found: "That service no longer exists.",
};
const input = "mt-1 block w-full rounded-md border border-white/10 bg-black px-2 py-1.5 text-sm text-zinc-100";
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");

export function LiveTruthSettings() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch("/api/control/live-truth", { cache: "no-store" }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean; data?: Data } | null;
    if (json?.ok && json.data) { setData(json.data); setError(null); } else setError("Live truth could not be loaded right now.");
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return <p className="text-sm text-zinc-400">{error}</p>;
  if (!data) return null;
  if (!data.services.length) return null;
  return (
    <section aria-labelledby="live-truth-heading" className="mt-8 rounded-xl border border-white/10 p-4">
      <h2 id="live-truth-heading" className="text-base font-semibold text-zinc-100">Live truth</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-zinc-400">
        V19 knows which commit it deployed. Give each service a version address that names the commit it is serving (for example <span className="font-mono">https://api.example.com/version</span> returning <span className="font-mono">{"{\"commit\":\"3f2a91c\"}"}</span>, or a response header such as <span className="font-mono">x-commit-sha</span>). V19 reads it every five minutes and shows both side by side here and in the desktop app (Deployments, Runs, Live truth). No answer, or one older than fifteen minutes, is not known, never a match. The first answer that differs for a release is written to the audit log.
      </p>
      <ul className="mt-4 divide-y divide-white/5">
        {data.services.map((row) => <Row key={row.serviceId} row={row} canManage={data.canManage} onChanged={load} />)}
      </ul>
    </section>
  );
}

function Row({ row, canManage, onChanged }: { row: LiveTruthRowJson; canManage: boolean; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(row.source?.versionUrl ?? "");
  const [header, setHeader] = useState(row.source?.headerName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const post = async (body: Record<string, unknown>) => {
    setBusy(true); setError(null);
    const res = await fetch("/api/control/live-truth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ serviceId: row.serviceId, ...body }) }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    setBusy(false);
    if (!json?.ok) { setError(ERRORS[json?.error ?? ""] ?? "That did not work. Try again."); return false; }
    await onChanged();
    return true;
  };
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-2 text-sm text-zinc-100"><span aria-hidden="true" className={`h-2 w-2 rounded-full ${DOT[row.truth.verdict]}`} />{row.service}</span>
        <span className="text-xs text-zinc-400">{row.environmentName} · {row.repositoryFullName}</span>
        <span className="text-xs text-zinc-300">{LIVE_TRUTH_LABEL[row.truth.verdict]}</span>
      </div>
      <p className="mt-1 text-sm leading-6 text-zinc-300">{row.truth.sentence}</p>
      <p className="text-xs text-zinc-500">V19 deployed <span className="font-mono">{short(row.truth.claimedSha)}</span> · service says <span className="font-mono">{short(row.truth.servedSha)}</span>{row.source ? <> · from <span className="font-mono">{row.source.host}</span>{row.source.headerName ? <> (header <span className="font-mono">{row.source.headerName}</span>)</> : null}</> : null}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {row.source && <button type="button" disabled={busy} onClick={() => void post({ action: "check" })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Check now</button>}
        {canManage && !editing && <button type="button" onClick={() => setEditing(true)} className="cockpit-btn cockpit-btn-sm">{row.source ? "Change address" : "Set version address"}</button>}
        {canManage && row.source && !editing && <button type="button" disabled={busy} onClick={() => void post({ action: "remove_source" })} className="cockpit-btn cockpit-btn-sm disabled:opacity-50">Stop</button>}
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </div>
      {editing && (
        <div className="mt-3 grid gap-3 rounded-lg border border-white/10 p-3 sm:grid-cols-3">
          <label className="text-xs text-zinc-400 sm:col-span-2">Version address<input value={url} onChange={(e) => setUrl(e.target.value)} className={`${input} font-mono`} placeholder="https://api.example.com/version" spellCheck={false} /></label>
          <label className="text-xs text-zinc-400">Read from header (optional)<input value={header} onChange={(e) => setHeader(e.target.value)} className={`${input} font-mono`} placeholder="x-commit-sha" spellCheck={false} /></label>
          <p className="text-xs leading-5 text-zinc-400 sm:col-span-3">Without a header, V19 reads the body: a JSON field named commit, sha, gitSha, revision or version, or one commit hash in plain text. Two different commits in one answer are shown as not known.</p>
          <div className="flex items-center gap-3 sm:col-span-3">
            <button type="button" disabled={busy || !url.trim()} onClick={() => void post({ action: "save_source", versionUrl: url, headerName: header }).then((ok) => { if (ok) setEditing(false); })} className="cockpit-btn cockpit-btn-primary cockpit-btn-sm disabled:opacity-50">Save</button>
            <button type="button" onClick={() => setEditing(false)} className="cockpit-btn cockpit-btn-sm">Cancel</button>
          </div>
        </div>
      )}
    </li>
  );
}
