/**
 * Deployments → Approvals → Handed to the Agent.
 *
 * The approvals you handed to the V19 Agent: each says, in one line, where it stands ("Waiting: its checks
 * passed. 2 of 3 checks passed; 1 still running."), opens to the six conditions the Agent checks, and has
 * Take back. Below the list, a standing hand-off: "approve my share of deploys to Staging for the next 3 days,
 * up to 5 deploys, while the diff stays under 30 files". The rules are in lib/approvalHandoff/handoffKernel.ts.
 */
import { useState } from "react";
import { Bot, Undo2 } from "lucide-react";
import { desktopClient, type HandoffView } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { CONDITION_TITLE, GRANT_REFUSAL_TEXT, STANDING_DEFAULT_MAX_FILES, STANDING_MAX_DAYS, STANDING_MAX_USES, handoffLine, type ConditionState, type GrantRefusal } from "../../../../lib/approvalHandoff/handoffKernel";

const STATUS_WORD: Record<HandoffView["status"], string> = { active: "Handed over", used: "Approved for you", ended: "Handed back", revoked: "Taken back", expired: "Ran out of time" };
const CONDITION_MARK: Record<ConditionState["status"], string> = { met: "✓", wait: "…", not_known: "?", not_applicable: "–", back: "!" };

export function handoffError(error: string): string {
  return error in GRANT_REFUSAL_TEXT ? GRANT_REFUSAL_TEXT[error as GrantRefusal] : humanError(error, "The hand-off couldn't be saved. Try again.");
}

export function HandoffConditions({ conditions }: { conditions: ConditionState[] }) {
  if (!conditions.length) return null;
  return (
    <ul className="aho-conditions" aria-label="What the Agent checks">
      {conditions.map((c) => (
        <li key={c.key} data-status={c.status}><span aria-hidden="true" className="aho-mark">{CONDITION_MARK[c.status]}</span><span className="aho-cond-title">{CONDITION_TITLE[c.key]}</span><span className="aho-cond-why">{c.why}</span></li>
      ))}
    </ul>
  );
}

export function ApprovalHandoffs({ data, environments, onChanged }: {
  data: { on: boolean; isAdmin: boolean; mine: HandoffView[] } | null;
  environments: Array<{ id: string; name: string }>;
  onChanged: () => void;
}) {
  const [form, setForm] = useState(false);
  const [envId, setEnvId] = useState("");
  const [repo, setRepo] = useState("");
  const [days, setDays] = useState(3);
  const [uses, setUses] = useState(5);
  const [maxFiles, setMaxFiles] = useState(STANDING_DEFAULT_MAX_FILES);
  const [migrations, setMigrations] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<{ text: string; error: boolean } | null>(null);

  if (!data) return null;
  if (!data.on && data.mine.length === 0) {
    return <p className="craft-empty-line px-4 py-3">{data.isAdmin ? "Approvers can hand a deploy approval to the Agent, which approves it for them once every check holds. Switch it on in the cockpit under Governance → Agent hand-offs." : "Handing approvals to the Agent is off in this workspace. An owner or admin can switch it on."}</p>;
  }

  async function takeBack(id: string) {
    setBusy(true);
    const r = await desktopClient.takeBackHandoff(id).catch(() => ({ ok: false as const, error: "approval_handoffs_unavailable" }));
    setBusy(false);
    setFlash(r.ok ? { text: "Taken back. The Agent won't approve it for you.", error: false } : { text: humanError(r.error, "Couldn't take it back. Try again."), error: true });
    onChanged();
  }

  async function standing() {
    if (!envId) { setFlash({ text: "Choose an environment.", error: true }); return; }
    setBusy(true);
    const r = await desktopClient.handOffStanding({ environmentId: envId, ...(repo.trim() ? { repositoryFullName: repo.trim() } : {}), days, maxUses: uses, maxFiles, allowMigrations: migrations, note }).catch(() => ({ ok: false as const, error: "approval_handoffs_unavailable" }));
    setBusy(false);
    if (!r.ok) { setFlash({ text: handoffError(r.error), error: true }); return; }
    setFlash({ text: `Handed over. The Agent approves your share of deploys to ${environments.find((e) => e.id === envId)?.name ?? "that environment"} while everything holds, up to ${uses}.`, error: false });
    setForm(false); setNote("");
    onChanged();
  }

  const active = data.mine.filter((h) => h.status === "active");
  const past = data.mine.filter((h) => h.status !== "active").slice(0, 6);
  return (
    <div className="aho">
      {flash && <p aria-live="polite" className="aq-flash" data-error={flash.error ? "true" : undefined}>{flash.text}</p>}
      {active.length === 0 && <p className="craft-empty-line px-4 py-3">Nothing handed over. On a waiting deploy, choose Approve when ready to let the Agent approve it for you once every check holds.</p>}
      <ul className="aho-list">
        {[...active, ...past].map((h) => (
          <li key={h.id} className="aho-row" data-status={h.status}>
            <Bot size={15} aria-hidden="true" className="aho-icon" />
            <div className="aho-body">
              <p className="aho-title">
                <span className="aq-chip">{STATUS_WORD[h.status]}</span>
                {h.scope === "request"
                  ? <span><span className="font-mono">{(h.repositoryFullName ?? "").replace(/^(github|forgejo|gitlab):/, "")}{h.commitSha ? `@${h.commitSha.slice(0, 7)}` : ""}</span> → {h.environment ?? "environment"}</span>
                  : <span>Every deploy to {h.environment ?? "environment"}{h.repositoryFullName ? <> of <span className="font-mono">{h.repositoryFullName}</span></> : null}, until {new Date(h.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>}
              </p>
              <p className="aho-line">{handoffLine(h)}</p>
              {h.status === "active" && h.conditions.length > 0 && <details><summary className="aho-more">What the Agent checks</summary><HandoffConditions conditions={h.conditions} /></details>}
              <p className="aho-note">Your reason: “{h.note}”{h.limits ? ` · diff up to ${h.limits.maxFiles} files${h.limits.allowMigrations ? ", migrations allowed" : ", no risky migrations"}` : ""}</p>
            </div>
            {h.status === "active" && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => void takeBack(h.id)}><Undo2 size={14} aria-hidden="true" />Take back</button>}
          </li>
        ))}
      </ul>
      {data.on && !form && <button type="button" className="btn-secondary btn-sm aho-new" onClick={() => setForm(true)}>Hand over deploys for a few days…</button>}
      {data.on && form && (
        <div className="aho-form" role="group" aria-label="Standing hand-off">
          <p className="aq-confirm-what">The Agent approves your share of deploys to one environment while you're away, each one only when its checks pass, the production guard is clear, Watch shows nothing failing and the change window is open. Bigger changes than your limits, and anything after a bad release, are left for a person. Never your own requests, never emergency bypasses.</p>
          <div className="aho-fields">
            <label>Environment<select value={envId} onChange={(e) => setEnvId(e.target.value)} className="aq-input"><option value="">Choose…</option>{environments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
            <label>Repository (optional)<input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="Any repository" className="aq-input" /></label>
            <label>For<select value={days} onChange={(e) => setDays(Number(e.target.value))} className="aq-input">{Array.from({ length: STANDING_MAX_DAYS }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d} day{d === 1 ? "" : "s"}</option>)}</select></label>
            <label>Up to<select value={uses} onChange={(e) => setUses(Number(e.target.value))} className="aq-input">{[1, 2, 3, 5, 10, STANDING_MAX_USES].map((n) => <option key={n} value={n}>{n} deploy{n === 1 ? "" : "s"}</option>)}</select></label>
            <label>Diff no bigger than<select value={maxFiles} onChange={(e) => setMaxFiles(Number(e.target.value))} className="aq-input">{[10, 30, 100, 300].map((n) => <option key={n} value={n}>{n} files</option>)}</select></label>
            <label className="aho-check"><input type="checkbox" checked={migrations} onChange={(e) => setMigrations(e.target.checked)} />Also database changes Roll back can't undo cleanly</label>
          </div>
          <div className="aq-confirm-row">
            <input aria-label="Reason" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reason, recorded with your name on each approval" className="aq-input" />
            <button type="button" className="btn-primary btn-sm" disabled={busy} onClick={() => void standing()}><Bot size={14} aria-hidden="true" />Hand it over</button>
            <button type="button" className="btn-secondary btn-quiet btn-sm" onClick={() => setForm(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}
