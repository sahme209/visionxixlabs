/**
 * Compare environments (Deployments → Runs → Compare environments). Before a promotion, one view of what
 * differs between two environments for one repository: commits the target doesn't have yet (and ones only
 * it has), migrations not yet run there read by the Undo check, flags set differently, secrets missing by
 * name, and whether the target's change window allows a deploy now (lib/promotionDiff). Read-only; it
 * never says a promotion is safe, and parts V19 could not read say so.
 */
import { useEffect, useMemo, useState } from "react";
import "./PromotionDiffPanel.css";
import { PROMOTION_VERDICT_LABEL, type PromotionDiff } from "../../../lib/promotionDiff/promotionDiffKernel";
import { UNDO_KIND_LABEL } from "../../../lib/undoCheck/undoKernel";
import { desktopClient, type DeploymentExecution } from "../lib/desktopClient";
import { humanError } from "../lib/errorMessages";

type Env = { id: string; name: string; tier: string; displayOrder: number };
type State = { kind: "idle" } | { kind: "loading" } | { kind: "error"; error: string } | { kind: "ready"; diff: PromotionDiff };

const TONE: Record<PromotionDiff["verdict"], string> = { same: "neutral", ready: "success", check_first: "attention", blocked: "failed", not_known: "neutral" };
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "—");
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "never");

export function PromotionDiffPanel({ executions }: { executions: DeploymentExecution[] }) {
  const [envs, setEnvs] = useState<Env[] | null>(null);
  const repositories = useMemo(() => [...new Set(executions.map((e) => e.repositoryFullName.replace(/^github:/, "")).filter((r) => /^[^/:]+\/[^/]+$/.test(r)))], [executions]);
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [repository, setRepository] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    let live = true;
    void desktopClient.listEnvironments().then((r) => {
      if (!live) return;
      const list = r.ok ? [...r.data.environments].sort((a, b) => a.displayOrder - b.displayOrder) : [];
      setEnvs(list);
      const prod = list.findIndex((e) => e.tier === "production");
      const target = prod >= 0 ? prod : list.length - 1;
      if (target > 0) { setTo(list[target].id); setFrom(list[target - 1].id); }
    }).catch(() => { if (live) setEnvs([]); });
    return () => { live = false; };
  }, []);
  useEffect(() => { if (!repository && repositories[0]) setRepository(repositories[0]); }, [repositories, repository]);

  const compare = async () => {
    if (!from || !to || !repository || from === to) return;
    setState({ kind: "loading" });
    const r = await desktopClient.promotionDiff(from, to, repository);
    setState(r.ok ? { kind: "ready", diff: r.data.diff } : { kind: "error", error: r.error });
  };
  useEffect(() => { void compare(); /* first compare once defaults are known */ }, [from && to && repository ? `${from}|${to}|${repository}` : ""]); // eslint-disable-line react-hooks/exhaustive-deps

  if (envs && envs.length < 2) return <p className="pd-empty">Add a second environment to compare them before promoting.</p>;
  if (!repositories.length) return <p className="pd-empty">No deploy runs yet. Once a repository has been deployed through V19, you can compare what each environment runs.</p>;

  return (
    <section className="promotion-diff" aria-label="Compare environments">
      <div className="pd-head">
        <div>
          <h2>Compare environments</h2>
          <p className="pd-intro">Before you promote, see what the target doesn't have yet: commits, database migrations, flags, secrets and its change window. Read from V19's own records and GitHub; nothing here changes anything.</p>
        </div>
      </div>
      <form className="pd-pick" onSubmit={(e) => { e.preventDefault(); void compare(); }}>
        <label>Repository<select value={repository} onChange={(e) => setRepository(e.target.value)}>{repositories.map((r) => <option key={r} value={r}>{r}</option>)}</select></label>
        <label>From<select value={from} onChange={(e) => setFrom(e.target.value)}>{(envs ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <span className="pd-arrow" aria-hidden="true">→</span>
        <label>To<select value={to} onChange={(e) => setTo(e.target.value)}>{(envs ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
        <button type="submit" className="btn-secondary btn-sm" disabled={!from || !to || from === to || state.kind === "loading"}>{state.kind === "loading" ? "Comparing…" : "Compare"}</button>
      </form>
      {from && from === to && <p className="pd-muted">Pick two different environments.</p>}
      {state.kind === "error" && <p className="pd-empty" role="alert">{humanError(state.error, "V19 could not compare these environments right now.")}</p>}
      {state.kind === "ready" && <DiffView diff={state.diff} />}
    </section>
  );
}

function DiffView({ diff }: { diff: PromotionDiff }) {
  const undo = diff.database.undo;
  return (
    <div className="pd-result" aria-live="polite">
      <div className="pd-verdict" data-tone={TONE[diff.verdict]}>
        <span className="pd-dot"><span aria-hidden="true" />{PROMOTION_VERDICT_LABEL[diff.verdict]}</span>
        <p>{diff.sentence}</p>
      </div>
      <dl className="pd-sides">
        <div><dt>{diff.from.name}</dt><dd><code>{short(diff.from.commit)}</code> · deployed {when(diff.from.deployedAt)}</dd></div>
        <div><dt>{diff.to.name}</dt><dd><code>{short(diff.to.commit)}</code> · deployed {when(diff.to.deployedAt)}</dd></div>
      </dl>
      {diff.items.length > 0 && (
        <ul className="pd-items">{diff.items.map((item, i) => <li key={i} data-tone={item.tone}><span className="pd-part">{item.part}</span>{item.text}</li>)}</ul>
      )}
      {diff.code.commits.length > 0 && (
        <details className="pd-section" open={diff.code.commits.length <= 8}>
          <summary>Commits that would reach {diff.to.name} ({diff.code.aheadBy}{diff.code.truncated ? ", list cut short" : ""})</summary>
          <ul className="pd-commits">{diff.code.commits.map((c) => <li key={c.sha}><code>{c.sha.slice(0, 7)}</code> {c.message}{c.author ? <span className="pd-muted"> · {c.author}</span> : null}</li>)}</ul>
        </details>
      )}
      {undo && (
        <details className="pd-section" open>
          <summary>Database: {undo.files.length} migration{undo.files.length === 1 ? "" : "s"} not yet run in {diff.to.name}</summary>
          <p className="pd-muted">{undo.sentence}</p>
          {undo.findings.length > 0 && <ul className="pd-commits">{undo.findings.slice(0, 10).map((f, i) => <li key={i}><span className="pd-part">{UNDO_KIND_LABEL[f.kind]}</span>{f.why}{f.saferWay ? <span className="pd-muted"> Safer: {f.saferWay}</span> : null}</li>)}</ul>}
          {undo.files.filter((f) => f.note).map((f) => <p key={f.path} className="pd-muted"><code>{f.path}</code>: {f.note}</p>)}
        </details>
      )}
      {diff.flags.length > 0 && (
        <details className="pd-section">
          <summary>Flags set differently ({diff.flags.length})</summary>
          <table className="pd-table"><thead><tr><th>Flag</th><th>{diff.from.name}</th><th>{diff.to.name}</th></tr></thead>
            <tbody>{diff.flags.map((f) => <tr key={f.key}><td><code>{f.key}</code></td><td>{f.from}</td><td>{f.to}</td></tr>)}</tbody></table>
        </details>
      )}
      {(diff.secrets.missingInTarget.length > 0 || diff.secrets.olderInTarget.length > 0 || diff.secrets.onlyInTarget.length > 0) && (
        <details className="pd-section">
          <summary>Secrets (names and versions only)</summary>
          {diff.secrets.missingInTarget.length > 0 && <p className="pd-muted">Missing in {diff.to.name}: {diff.secrets.missingInTarget.join(", ")}</p>}
          {diff.secrets.olderInTarget.length > 0 && <p className="pd-muted">Older version in {diff.to.name}: {diff.secrets.olderInTarget.map((s) => `${s.name} (v${s.to} vs v${s.from})`).join(", ")}</p>}
          {diff.secrets.onlyInTarget.length > 0 && <p className="pd-muted">Only in {diff.to.name}: {diff.secrets.onlyInTarget.join(", ")}</p>}
        </details>
      )}
      <p className="pd-muted">{diff.to.name} change window: {diff.window.label}</p>
    </div>
  );
}
