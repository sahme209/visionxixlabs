/**
 * Live truth (Deployments → Runs → Live truth). For each V19 Watch service: the commit V19 deployed last to its
 * environment, the commit the running service says it serves (read from the version address set in the cockpit,
 * Watch → Live truth) and whether they agree (lib/watch/liveTruth.ts). No answer, a failed or old answer is
 * "Not known", never a match. Read-only apart from "Check now" (at most once a minute per service).
 */
import { useCallback, useEffect, useState } from "react";
import "./PromotionDiffPanel.css";
import { LIVE_TRUTH_LABEL, type LiveTruthRowJson, type LiveTruthVerdict } from "../../../lib/watch/liveTruth";
import { desktopClient } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";

const TONE: Record<LiveTruthVerdict, string> = { matches: "success", serving_previous: "failed", serving_other: "attention", not_known: "neutral" };
const ORDER: Record<LiveTruthVerdict, number> = { serving_previous: 0, serving_other: 1, not_known: 2, matches: 3 };
const HISTORY_WORD: Record<LiveTruthVerdict, string> = { matches: "same", serving_previous: "previous", serving_other: "other", not_known: "not known" };
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");

type State = { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; rows: LiveTruthRowJson[] };

export function LiveTruthPanel() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await desktopClient.liveTruth();
    setState(r.ok ? { kind: "ready", rows: r.data.services } : { kind: "error", error: r.error });
  }, []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { void load(); }, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  const checkNow = async (serviceId: string) => {
    setBusy(serviceId); setNote(null);
    const r = await desktopClient.liveTruthCheck(serviceId);
    if (!r.ok) setNote(r.error === "read_recently" ? "Checked less than a minute ago. Try again shortly." : humanError(r.error, "V19 could not read the version address right now."));
    await load();
    setBusy(null);
  };

  if (state.kind === "loading") return <p className="pd-muted">Asking each service which commit it serves…</p>;
  if (state.kind === "error") return <p className="pd-empty" role="alert">{humanError(state.error, "V19 could not read Live truth right now.")}</p>;
  if (!state.rows.length) return <p className="pd-empty">No services are watched yet. Add one in the cockpit under Watch, then give it a version address under Live truth.</p>;

  const rows = [...state.rows].sort((a, b) => ORDER[a.truth.verdict] - ORDER[b.truth.verdict]);
  return (
    <section className="promotion-diff" aria-label="Live truth">
      <div className="pd-head">
        <div>
          <h2>Live truth</h2>
          <p className="pd-intro">V19 knows what it deployed. This asks each service which commit it is really serving, from the version address you set in the cockpit (Watch, Live truth), and compares the two every five minutes. No answer, or an answer older than fifteen minutes, is shown as not known.</p>
        </div>
      </div>
      {note && <p className="pd-muted" role="status">{note}</p>}
      <ul className="pd-items" aria-live="polite">
        {rows.map((row) => (
          <li key={row.serviceId} className="lt-row">
            <div className="pd-verdict" data-tone={TONE[row.truth.verdict]}>
              <span className="pd-dot"><span aria-hidden="true" />{row.service} · {row.environmentName} · {LIVE_TRUTH_LABEL[row.truth.verdict]}</span>
              <p>{row.truth.sentence}</p>
              <dl className="pd-sides">
                <div><dt>V19 deployed</dt><dd><code>{short(row.truth.claimedSha)}</code>{row.claimedSince ? ` · ${new Date(row.claimedSince).toLocaleString()}` : ""}</dd></div>
                <div><dt>Service says</dt><dd><code>{short(row.truth.servedSha)}</code>{row.source ? ` · from ${row.source.host}${row.source.headerName ? ` (header ${row.source.headerName})` : ""}` : " · no version address"}</dd></div>
              </dl>
              {row.history.length > 1 && (
                <p className="pd-muted">Last readings, oldest first: {row.history.slice().reverse().map((h) => HISTORY_WORD[h.verdict]).join(" → ")}</p>
              )}
              {row.source && (
                <div><button type="button" className="btn-secondary btn-sm" disabled={busy === row.serviceId} onClick={() => void checkNow(row.serviceId)}>{busy === row.serviceId ? "Checking…" : "Check now"}</button></div>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="pd-muted">{missingNote(rows)}</p>
    </section>
  );
}

function missingNote(rows: LiveTruthRowJson[]): string {
  const missing = rows.filter((r) => !r.source).length;
  return missing ? `${missing} service${missing === 1 ? " has" : "s have"} no version address yet, so V19 cannot ask ${missing === 1 ? "it" : "them"}.` : "";
}
