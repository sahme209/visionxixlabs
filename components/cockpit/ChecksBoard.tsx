"use client";
import { useCallback, useEffect, useState } from "react";
import { StatusDot } from "./StatusDot";
import { toneFor } from "@/lib/cockpit/statusTone";
import { shortDigest } from "@/lib/releaseops/artifactDigest";
import { formatCents, formatDelta } from "@/lib/releaseops/costEstimate";
import { LIBRARY_CATEGORIES, libraryFor, type LibraryEntry } from "@/lib/releaseops/checkLibrary";
import { allowLine, findingBlocks, findingWhere, orderFindings, sarifHeadline, type SarifResultView } from "@/lib/releaseops/sarifPresentation";
import { CHECK_KINDS, CHECK_STAGES, KIND_LABEL, STAGE_LABEL, type CheckKind, type CheckStage } from "@/lib/releaseops/deploymentChecks";

interface Check { key: string; name: string; kind: CheckKind; stage: CheckStage; mode: "blocking" | "advisory"; spec: Record<string, unknown>; enabled: boolean; version: number }
interface LatestResult { status: string; checkVersion: number; runUrl: string | null; reportedAt: string; monthlyCostCents?: number; previousMonthlyCostCents?: number; statusReason?: string; artifactDigest?: string; environmentSlug?: string; migrations?: { files: number; destructive: number; locking: number; allowed: number; findings: Array<{ file: string; line: number; rule: string; severity: string; advice: string; allowed: boolean }> }; sarif?: SarifResultView }
interface Board { canEdit: boolean; latestResults?: Record<string, LatestResult> | null; checks: Check[]; coverage: { stages: Array<{ stage: CheckStage; blocking: number; advisory: number }>; uncovered: CheckStage[] } }
interface Draft { key: string; name: string; kind: CheckKind; stage: CheckStage; mode: "blocking" | "advisory"; fields: Record<string, string>; enabled: boolean; expectedVersion?: number }

const FIELDS: Record<CheckKind, Array<{ name: string; label: string; placeholder: string; numeric?: boolean; multiline?: boolean; options?: string[]; boolean?: boolean; optional?: boolean }>> = {
  smoke_test: [{ name: "url", label: "URL", placeholder: "https://app.example.com/health" }, { name: "expectStatus", label: "Expected status", placeholder: "200", numeric: true }, { name: "maxLatencyMs", label: "Max latency (ms)", placeholder: "500", numeric: true }],
  health_check: [{ name: "metric", label: "Metric", placeholder: "http.5xx_rate" }, { name: "comparison", label: "Passes when value is", placeholder: "below", options: ["below", "above"] }, { name: "threshold", label: "Threshold", placeholder: "0.01", numeric: true }, { name: "windowMinutes", label: "Window (minutes)", placeholder: "10", numeric: true }],
  migration_dry_run: [{ name: "workflowPath", label: "Workflow file", placeholder: ".github/workflows/migrate.yml" }, { name: "job", label: "Job", placeholder: "dry-run" }],
  custom_script: [{ name: "scriptPath", label: "Script path in the repository", placeholder: "scripts/smoke.sh" }, { name: "runner", label: "Runs on", placeholder: "github_actions", options: ["github_actions", "customer_runner"] }],
  marketplace_action: [{ name: "action", label: "GitHub Action", placeholder: "aquasecurity/trivy-action" }, { name: "commit", label: "Pinned commit SHA", placeholder: "40-character commit of the release you reviewed" }, { name: "inputs", label: "Inputs (name=value, one per line)", placeholder: "scan-type=fs\nseverity=CRITICAL,HIGH", multiline: true }, { name: "secrets", label: "Repository secrets it needs (names only, one per line)", placeholder: "SNYK_TOKEN", multiline: true, optional: true }],
  manual_checklist: [{ name: "items", label: "Items (one per line)", placeholder: "Status page updated\nOn-call notified", multiline: true }],
  resilience_experiment: [{ name: "tool", label: "Tool", placeholder: "Gremlin, Chaos Mesh, AWS FIS…" }, { name: "experiment", label: "Experiment", placeholder: "Stop one task and confirm recovery" }, { name: "environmentScope", label: "Runs in", placeholder: "non_production", options: ["non_production", "production"] }],
  supply_chain: [{ name: "evidence", label: "Evidence", placeholder: "sbom", options: ["sbom", "slsa_provenance", "sbom_and_provenance"] }, { name: "verifier", label: "Verified by", placeholder: "cosign, slsa-verifier, syft…" }],
  security_scan: [{ name: "tool", label: "Scanner", placeholder: "Snyk, Trivy, CodeQL…" }, { name: "maxCritical", label: "Max critical findings", placeholder: "0", numeric: true }, { name: "maxHigh", label: "Max high findings", placeholder: "0", numeric: true }, { name: "newOnly", label: "With a SARIF report, count only findings the last passing release didn't have", placeholder: "no", options: ["no", "yes"], boolean: true }, { name: "allowed", label: "Allowed findings (optional, one per line: fingerprint, last day, reason)", placeholder: "3f9a0c1e7b2d4a56 2027-01-31 False positive: test fixture, not shipped", multiline: true, optional: true }],
  cost_estimate: [{ name: "tool", label: "Estimated with", placeholder: "infracost", options: ["infracost"] }, { name: "path", label: "Infrastructure code path", placeholder: "infra" }, { name: "maxMonthlyIncreaseUsd", label: "Max monthly increase (USD)", placeholder: "500", numeric: true }],
  artifact_digest: [{ name: "image", label: "Image (registry/repository, no tag; leave empty for a source or file digest)", placeholder: "ghcr.io/acme/web", optional: true }, { name: "signerWorkflow", label: "Require a Sigstore signature by this workflow (optional; applies to every environment, including development)", placeholder: "https://github.com/acme/web/.github/workflows/release.yml@refs/heads/main", optional: true }],
  migration_safety: [{ name: "path", label: "Migrations folder", placeholder: "prisma/migrations" }, { name: "dialect", label: "Database", placeholder: "postgresql", options: ["postgresql", "mysql"] }, { name: "blockLocking", label: "Also fail on statements that lock busy tables", placeholder: "no", options: ["no", "yes"], boolean: true }],
  code_coverage: [{ name: "tool", label: "Measured with", placeholder: "Vitest, Jest, pytest-cov, JaCoCo…" }, { name: "minLinePercent", label: "Minimum line coverage (%)", placeholder: "80", numeric: true }, { name: "maxDropPercent", label: "Largest allowed drop against the last passing release (points, optional)", placeholder: "2", numeric: true, optional: true }],
  policy_conftest: [{ name: "policyPath", label: "Rego policy folder", placeholder: "policy" }, { name: "targets", label: "Files to check (one path per line)", placeholder: "k8s/deployment.yaml\nterraform/plan.json", multiline: true }, { name: "namespace", label: "Rego package (optional)", placeholder: "main", optional: true }],
};
const EMPTY: Draft = { key: "", name: "", kind: "smoke_test", stage: "verify", mode: "blocking", fields: {}, enabled: true };
const ERRORS: Record<string, string> = {
  workspace_admin_required: "Only workspace owners and admins can change checks.",
  check_exists: "A check with this key already exists. Edit it instead.",
  check_changed: "Someone changed or removed this check after you loaded it. The list has been reloaded.",
  check_limit_reached: "This workspace has reached its check limit.",
};

const formatUsd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

function specFrom(d: Draft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of FIELDS[d.kind]) {
    const raw = d.fields[f.name] ?? f.options?.[0] ?? "";
    if (f.optional && !raw.trim()) continue;
    out[f.name] = f.boolean ? raw === "yes" : f.multiline ? raw.split("\n").map((s) => s.trim()).filter(Boolean) : f.numeric ? Number(raw) : raw.trim();
  }
  return out;
}
function fieldsFrom(c: Check): Record<string, string> {
  return Object.fromEntries(FIELDS[c.kind].map((f) => [f.name, f.boolean ? (c.spec[f.name] === true ? "yes" : "no") : Array.isArray(c.spec[f.name]) ? (c.spec[f.name] as string[]).join("\n") : String(c.spec[f.name] ?? "")]));
}
function summary(c: Check): string {
  const s = c.spec;
  switch (c.kind) {
    case "smoke_test": return `${s.url} → ${s.expectStatus} within ${s.maxLatencyMs} ms`;
    case "health_check": return `${s.metric} ${s.comparison} ${s.threshold} over ${s.windowMinutes} min`;
    case "migration_dry_run": return `${s.workflowPath} · job ${s.job}`;
    case "custom_script": return `${s.scriptPath} on ${s.runner === "github_actions" ? "GitHub Actions" : "your runner"}`;
    case "manual_checklist": return `${(s.items as string[]).length} items`;
    case "marketplace_action": return `${s.action}@${String(s.commit).slice(0, 12)}${(s.inputs as string[]).length ? ` · ${(s.inputs as string[]).length} inputs` : ""}`;
    case "resilience_experiment": return `${s.experiment} with ${s.tool} (${String(s.environmentScope).replaceAll("_", " ")})`;
    case "supply_chain": return `${String(s.evidence).replaceAll("_", " ")} verified by ${s.verifier}`;
    case "security_scan": return `${s.tool} · at most ${s.maxCritical} critical, ${s.maxHigh} high${s.newOnly === true ? " new" : ""}${Array.isArray(s.allowed) && s.allowed.length ? ` · ${s.allowed.length} allowed` : ""}`;
    case "artifact_digest": return `Every environment must deploy the same ${s.image ? `${s.image} ` : "build "}digest for a release${s.signerWorkflow ? `, signed by ${String(s.signerWorkflow).replace(/^https:\/\/github\.com\//, "")}` : ""}`;
    case "migration_safety": return `New ${String(s.dialect)} migrations in ${String(s.path)} · fails on unmarked destructive SQL${s.blockLocking ? " and on table-locking statements" : ""}`;
    case "policy_conftest": return `OPA rules in ${String(s.policyPath)} against ${(s.targets as string[]).length} path${(s.targets as string[]).length === 1 ? "" : "s"}${s.namespace ? ` · package ${String(s.namespace)}` : ""} · fails on any deny`;
    case "code_coverage": return `${s.tool} · at least ${s.minLinePercent}% of lines${s.maxDropPercent !== undefined ? ` · may fall at most ${s.maxDropPercent} points` : ""}`;
    case "cost_estimate": return `Infracost on ${s.path} · fails above +${formatUsd(Number(s.maxMonthlyIncreaseUsd))}/month`;
  }
}

export function ChecksBoard() {
  const [board, setBoard] = useState<Board | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const res = await fetch("/api/control/checks", { cache: "no-store" }); const body = await res.json(); if (!res.ok || !body.ok) throw new Error(); setBoard(body.data); setLoadError(false); }
    catch { setLoadError(true); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function send(method: "POST" | "DELETE", payload: unknown) {
    setBusy(true); setMessages([]);
    try {
      const res = await fetch("/api/control/checks", { method, body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; issues?: string[] } | null;
      if (res.ok && body?.ok) { setDraft(EMPTY); await load(); return; }
      setMessages(body?.issues?.length ? body.issues.map((issue) => friendlyIssue(issue, draft.kind)) : [ERRORS[body?.error ?? ""] ?? "The change could not be saved. Try again."]);
      if (body?.error === "check_changed") await load();
    } catch { setMessages(["The change could not be reached. Try again."]); }
    finally { setBusy(false); }
  }

  if (loadError) return <div role="alert" className="cockpit-notice mt-8"><p>Checks could not be loaded. Refresh to try again.</p><button type="button" onClick={() => void load()} className="cockpit-btn cockpit-btn-sm">Try again</button></div>;
  if (!board) return <p role="status" className="cockpit-loading mt-8">Loading checks…</p>;
  const editing = draft.expectedVersion !== undefined;
  const input = "mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100";

  return (
    <div className="mt-8 space-y-8">
      <ol aria-label="Checks per release stage" className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {board.coverage.stages.map((s) => (
          <li key={s.stage} className="rounded-xl border border-white/8 bg-[#111111] p-4">
            <p className="text-xs text-zinc-400">{STAGE_LABEL[s.stage]}</p>
            <p className="mt-2 text-sm text-zinc-100">{s.blocking + s.advisory === 0 ? "No checks" : `${s.blocking} blocking · ${s.advisory} advisory`}</p>
          </li>))}
      </ol>
      {board.coverage.uncovered.includes("verify") && <p className="rounded-lg border border-white/10 bg-white/4 p-3 text-sm text-amber-200">Nothing is checked at Verify, so a release can be marked complete without any recorded proof that it works.</p>}

      {board.checks.length === 0 ? <p className="text-sm text-zinc-400">No checks yet.{board.canEdit ? " Add one below." : ""}</p> : (
        <ul className="divide-y divide-white/[0.07] rounded-xl border border-white/8">
          {board.checks.map((c) => (
            <li key={c.key} className="flex flex-wrap items-start gap-3 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm text-zinc-100">{c.name} <span className="font-mono text-xs text-zinc-400">{c.key} · v{c.version}</span></p>
                <p className="mt-1 text-xs text-zinc-400">{STAGE_LABEL[c.stage]} · {KIND_LABEL[c.kind]} · {c.mode}{c.enabled ? "" : " · disabled"}</p>
                <p className="mt-1 break-all font-mono text-xs text-zinc-300">{summary(c)}</p>
                <LatestResultLine check={c} latest={board.latestResults === null ? "unavailable" : board.latestResults?.[c.key]} canEdit={board.canEdit} />
                {c.kind === "manual_checklist" && c.enabled && <ConfirmChecklist check={c} onRecorded={() => void load()} />}
              </div>
              {board.canEdit && <div className="flex gap-3 text-xs">
                <button type="button" className="text-zinc-300 underline-offset-2 hover:underline" aria-label={`Edit ${c.name}`} onClick={() => setDraft({ key: c.key, name: c.name, kind: c.kind, stage: c.stage, mode: c.mode, fields: fieldsFrom(c), enabled: c.enabled, expectedVersion: c.version })}>Edit</button>
                <button type="button" className="text-zinc-300 underline-offset-2 hover:underline" aria-label={`Remove ${c.name}`} disabled={busy} onClick={() => void send("DELETE", { key: c.key, expectedVersion: c.version })}>Remove</button>
              </div>}
            </li>))}
        </ul>)}

      {board.canEdit ? (
        <form className="rounded-xl border border-white/8 bg-[#111111] p-4" onSubmit={(e) => { e.preventDefault(); void send("POST", { check: { key: draft.key.trim(), name: draft.name.trim(), kind: draft.kind, stage: draft.stage, mode: draft.mode, spec: specFrom(draft) }, enabled: draft.enabled, ...(editing ? { expectedVersion: draft.expectedVersion } : {}) }); }}>
          <h2 className="text-base font-medium">{editing ? `Edit ${draft.name}` : "Add a check"}</h2>
          {!editing && <CheckLibraryPicker existing={new Set(board.checks.map((c) => c.key))} onPick={(e) => { setMessages(e.edit?.length ? [`Change the example ${e.edit.join(" and ")} before adding this check.`] : []); setDraft({ key: e.check.key, name: e.check.name, kind: e.check.kind, stage: e.check.stage, mode: e.check.mode, enabled: true, fields: fieldsFrom({ ...e.check, enabled: true, version: 1 } as Check) }); }} />}
          {!editing && <DraftWithAi onDraft={(d) => setDraft({ key: d.key, name: d.name, kind: d.kind, stage: d.stage, mode: d.mode, enabled: true, fields: fieldsFrom({ ...d, enabled: true, version: 1 } as Check) })} />}
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="text-xs text-zinc-400">Name<input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={input} /></label>
            <label className="text-xs text-zinc-400">Key<input required value={draft.key} readOnly={editing} onChange={(e) => setDraft({ ...draft, key: e.target.value.toLowerCase() })} placeholder="health-probe" className={`${input} font-mono`} /></label>
            <label className="text-xs text-zinc-400">Kind<select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as CheckKind, fields: {} })} className={input}>{CHECK_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Stage<select value={draft.stage} onChange={(e) => setDraft({ ...draft, stage: e.target.value as CheckStage })} className={input}>{CHECK_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Mode<select value={draft.mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Draft["mode"] })} className={input}><option value="blocking">Blocking</option><option value="advisory">Advisory</option></select></label>
            <label className="flex items-center gap-2 self-end pb-2 text-xs text-zinc-300"><input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />Enabled</label>
            {FIELDS[draft.kind].map((f) => (
              <label key={f.name} className={`text-xs text-zinc-400 ${f.multiline ? "sm:col-span-2" : ""}`}>{f.label}
                {f.options ? <select value={draft.fields[f.name] ?? f.options[0]} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, [f.name]: e.target.value } })} className={input}>{f.options.map((o) => <option key={o} value={o}>{o.replaceAll("_", " ")}</option>)}</select>
                  : f.multiline ? <textarea rows={4} value={draft.fields[f.name] ?? ""} placeholder={f.placeholder} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, [f.name]: e.target.value } })} className={input} />
                  : <input value={draft.fields[f.name] ?? ""} placeholder={f.placeholder} inputMode={f.numeric ? "decimal" : undefined} onChange={(e) => setDraft({ ...draft, fields: { ...draft.fields, [f.name]: e.target.value } })} className={`${input} font-mono`} />}
              </label>))}
          </div>
          <div className="mt-4 flex gap-3">
            <button type="submit" disabled={busy} className="cockpit-btn cockpit-btn-primary disabled:opacity-50">{busy ? "Saving…" : editing ? "Save change" : "Add check"}</button>
            {editing && <button type="button" onClick={() => { setDraft(EMPTY); setMessages([]); }} className="cockpit-btn">Cancel</button>}
          </div>
          <div aria-live="polite">{messages.length > 0 && <ul className="mt-3 list-disc pl-5 text-sm text-amber-300">{messages.map((m) => <li key={m}>{m}</li>)}</ul>}</div>
        </form>
      ) : <p className="text-sm text-zinc-400">Only workspace owners and admins can change checks.</p>}
      {board.checks.length > 0 && <WorkflowPreview revision={board.checks.map((c) => `${c.key}@${c.version}:${c.enabled}`).join(",")} />}
      <p className="text-xs leading-5 text-zinc-400">Checks are recorded configuration in this step. The CI workflow below is generated for you to review and merge in your repository; collecting results and enforcing blocking checks at stage transitions come next. Nothing on this page runs a check or changes a release.</p>
    </div>);
}

function WorkflowPreview({ revision }: { revision: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<{ kind: "idle" | "loading" | "error" } | { kind: "ready"; yaml: string; path: string; skipped: Array<{ key: string; reason: string }> }>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  useEffect(() => { setState({ kind: "idle" }); }, [revision]);
  useEffect(() => {
    if (!open || state.kind !== "idle") return;
    setState({ kind: "loading" });
    fetch("/api/control/checks/workflow", { cache: "no-store" }).then((r) => r.json()).then((b) => b?.ok ? setState({ kind: "ready", yaml: b.data.yaml, path: b.data.path, skipped: b.data.skipped }) : setState({ kind: "error" })).catch(() => setState({ kind: "error" }));
  }, [open, state.kind]);
  return (
    <details className="rounded-xl border border-white/8 bg-[#111111] p-4" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-base font-medium">CI workflow for these checks</summary>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-400">A GitHub Actions workflow that runs the CI-runnable checks in your repository when you start it for a stage. Review it and add it through a pull request; V19 does not write it to your repository.</p>
      {state.kind === "loading" && <p className="mt-3 text-sm text-zinc-400">Generating…</p>}
      {state.kind === "error" && <p className="mt-3 text-sm text-amber-300">The workflow could not be generated. Try again.</p>}
      {state.kind === "ready" && <div className="mt-4">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <code className="font-mono text-xs text-zinc-300">{state.path}</code>
          <button type="button" className="cockpit-btn" onClick={() => { void navigator.clipboard?.writeText(state.yaml).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? "Copied" : "Copy"}</button>
          <a href="/api/control/checks/workflow?format=yaml" className="cockpit-btn">Download</a>
        </div>
        <AgentPullRequestPrompt path={state.path} />
        {state.skipped.length > 0 && <ul className="mt-3 list-disc pl-5 text-xs leading-5 text-zinc-400">{state.skipped.map((s) => <li key={s.key}><span className="font-mono">{s.key}</span>: not in this file, {s.reason}.</li>)}</ul>}
        <pre tabIndex={0} aria-label="Generated workflow" className="mt-3 max-h-96 overflow-auto rounded-lg border border-white/10 bg-black/40 p-3 font-mono text-xs leading-5 text-zinc-200">{state.yaml}</pre>
      </div>}
    </details>);
}

function LatestResultLine({ check, latest, canEdit = false }: { check: Check; latest: LatestResult | "unavailable" | undefined; canEdit?: boolean }) {
  if (latest === "unavailable") return <p className="mt-1 text-xs text-zinc-400">Results could not be read.</p>;
  if (!latest) return <p className="cockpit-empty-line mt-1">No result recorded yet.</p>;
  const when = new Date(latest.reportedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return <><p className="mt-1 text-xs text-zinc-400">Last result: <StatusDot tone={toneFor(latest.status)} label={latest.status} className="text-xs" /> · {when}{latest.checkVersion !== check.version && <> · <span className="text-amber-300">ran version {latest.checkVersion}, current is {check.version}</span></>}{latest.runUrl && <> · <a href={latest.runUrl} className="underline underline-offset-2" target="_blank" rel="noreferrer">CI run</a></>}{latest.monthlyCostCents !== undefined && <><br /><span className="text-zinc-300">Estimated {formatCents(latest.monthlyCostCents)}/month</span>{latest.previousMonthlyCostCents !== undefined && <> · {formatDelta(latest.monthlyCostCents - latest.previousMonthlyCostCents)} from the previous commit</>}</>}{latest.statusReason === "over_cost_limit" && <> · <span className="text-rose-300">over the increase limit, so V19 recorded it as failed</span></>}{latest.statusReason === "cost_missing" && <> · <span className="text-amber-300">no cost was reported, so V19 recorded an error</span></>}{latest.artifactDigest && <><br /><span className="text-zinc-300">Deployed <code>{shortDigest(latest.artifactDigest)}</code>{latest.environmentSlug ? ` to ${latest.environmentSlug}` : ""}</span></>}{latest.statusReason === "digest_changed" && <> · <span className="text-rose-300">a different image than this release used before, so V19 recorded it as failed</span></>}{latest.statusReason === "digest_missing" && <> · <span className="text-amber-300">no image digest was reported, so V19 recorded an error</span></>}{latest.migrations && Array.isArray(latest.migrations.findings) && <><br /><span className="text-zinc-300">{latest.migrations.files} new migration{latest.migrations.files === 1 ? "" : "s"}: {latest.migrations.destructive} destructive, {latest.migrations.locking} locking{latest.migrations.allowed ? `, ${latest.migrations.allowed} allowed by marker` : ""}</span>{latest.migrations.findings.filter((f) => !f.allowed).slice(0, 5).map((f) => <span key={`${f.file}:${f.line}:${f.rule}`} className="block text-zinc-400">{f.file}:{f.line} · {f.rule.replaceAll("_", " ")} · {f.advice}</span>)}</>}{latest.statusReason === "destructive_migration" && <> · <span className="text-rose-300">destructive SQL without an allow marker, so V19 recorded it as failed</span></>}{latest.statusReason === "locking_migration" && <> · <span className="text-rose-300">table-locking SQL, which this check blocks</span></>}{latest.statusReason === "migrations_missing" && <> · <span className="text-amber-300">CI did not send the migrations, so V19 recorded an error</span></>}</p>{latest.sarif && <SarifFindings sarif={latest.sarif} status={latest.status} statusReason={latest.statusReason} spec={check.spec} canEdit={canEdit} />}</>;
}

function ConfirmChecklist({ check, onRecorded }: { check: Check; onRecorded: () => void }) {
  const items = Array.isArray(check.spec.items) ? (check.spec.items as string[]) : [];
  const [ticked, setTicked] = useState<boolean[]>(() => items.map(() => false));
  const [sha, setSha] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" | "done" } | { kind: "error"; message: string }>({ kind: "idle" });
  const ready = ticked.every(Boolean) && /^[0-9a-f]{40}$/.test(sha.trim());
  async function confirm() {
    setState({ kind: "busy" });
    try {
      const res = await fetch("/api/control/checks/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checkKey: check.key, checkVersion: check.version, commitSha: sha.trim(), confirmedItems: items }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string } | null;
      if (res.ok && body?.ok) { setState({ kind: "done" }); setTicked(items.map(() => false)); setSha(""); onRecorded(); return; }
      setState({ kind: "error", message: body?.error === "approver_role_required" ? "Only owners, admins, operators and security reviewers can confirm checklists." : body?.error === "check_changed" ? "The checklist changed. Reload and confirm the current items." : "The confirmation could not be recorded. Try again." });
    } catch { setState({ kind: "error", message: "The confirmation could not be reached. Try again." }); }
  }
  return (
    <details className="mt-2 text-xs text-zinc-300">
      <summary className="cursor-pointer py-1 text-zinc-300">Confirm for a commit</summary>
      <fieldset className="mt-2 space-y-1.5">
        <legend className="sr-only">Checklist items for {check.name}</legend>
        {items.map((item, i) => <label key={i} className="flex items-start gap-2"><input type="checkbox" checked={ticked[i] ?? false} onChange={(e) => setTicked(ticked.map((t, j) => (j === i ? e.target.checked : t)))} />{item}</label>)}
      </fieldset>
      <label className="mt-2 block text-zinc-400">Commit SHA (40 characters)<input value={sha} onChange={(e) => setSha(e.target.value.toLowerCase())} spellCheck={false} className="mt-1 block w-full max-w-md rounded-lg border border-white/10 bg-black/30 px-2 py-1.5 font-mono text-xs text-zinc-100" /></label>
      <button type="button" disabled={!ready || state.kind === "busy"} onClick={() => void confirm()} className="cockpit-btn cockpit-btn-primary mt-2 disabled:opacity-50">{state.kind === "busy" ? "Recording…" : "Confirm all items"}</button>
      <span aria-live="polite" className="ml-2">{state.kind === "done" ? "Recorded for this commit." : state.kind === "error" ? <span className="text-amber-300">{state.message}</span> : null}</span>
    </details>);
}

function DraftWithAi({ onDraft }: { onDraft: (d: Omit<Check, "enabled" | "version">) => void }) {
  const [text, setText] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" | "filled" } | { kind: "error"; message: string }>({ kind: "idle" });
  async function draft() {
    setState({ kind: "busy" });
    try {
      const res = await fetch("/api/control/checks/draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description: text.trim() }) });
      const body = await res.json().catch(() => null) as { ok?: boolean; error?: string; draft?: Omit<Check, "enabled" | "version"> } | null;
      if (body?.ok && body.draft) { onDraft(body.draft); setState({ kind: "filled" }); return; }
      setState({ kind: "error", message: body?.error === "draft_invalid" ? "The AI draft did not pass validation. Fill the form yourself or try a clearer description." : body?.error === "workspace_admin_required" ? "Only owners and admins can draft checks." : "AI drafting is not available for this workspace right now. Fill the form yourself." });
    } catch { setState({ kind: "error", message: "AI drafting could not be reached. Fill the form yourself." }); }
  }
  return (
    <details className="mt-3 rounded-lg border border-white/8 p-3 text-sm">
      <summary className="cursor-pointer text-zinc-300">Draft with AI</summary>
      <label className="mt-2 block text-xs text-zinc-400">Describe the check
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Fail the release if /health on staging is slower than 500 ms" className="mt-1 block w-full rounded-lg border border-white/10 bg-black/30 px-3 py-2 text-sm text-zinc-100" />
      </label>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" disabled={!text.trim() || state.kind === "busy"} onClick={() => void draft()} className="cockpit-btn disabled:opacity-50">{state.kind === "busy" ? "Drafting…" : "Fill the form"}</button>
        <span aria-live="polite" className={`text-xs ${state.kind === "error" ? "text-amber-300" : "text-zinc-400"}`}>{state.kind === "filled" ? "Draft filled below. Review it, then add the check." : state.kind === "error" ? state.message : "Uses your workspace's governed AI. Nothing is saved until you add the check."}</span>
      </div>
    </details>);
}

function CheckLibraryPicker({ existing, onPick }: { existing: ReadonlySet<string>; onPick: (e: LibraryEntry) => void }) {
  const available = libraryFor(existing);
  if (!available.length) return null;
  return (
    <details className="mt-3 rounded-lg border border-white/8 p-3 text-sm">
      <summary className="cursor-pointer text-zinc-300">Start from the library <span className="text-xs text-zinc-500">{available.length} reviewed checks</span></summary>
      <p className="mt-2 text-xs leading-5 text-zinc-400">Each GitHub Action is pinned to the commit of a published release. Picking one fills the form below; nothing is saved until you add it.</p>
      {LIBRARY_CATEGORIES.map((cat) => {
        const entries = available.filter((e) => e.category === cat);
        if (!entries.length) return null;
        return (
          <div key={cat} className="mt-3">
            <h3 className="text-xs font-medium text-zinc-300">{cat}</h3>
            <ul className="mt-1 space-y-1">{entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 rounded-md px-2 py-1.5 hover:bg-white/[0.03]">
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-zinc-100">{e.check.name} <span className="text-xs text-zinc-500">{STAGE_LABEL[e.check.stage]} · {KIND_LABEL[e.check.kind]}</span></p>
                  <p className="text-xs text-zinc-400">{e.summary}{e.source && <> Release <a href={e.source.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{e.source.release}</a>.</>}</p>
                </div>
                <button type="button" onClick={() => onPick(e)} aria-label={`Use ${e.check.name}`} className="cockpit-btn">Use</button>
              </li>))}</ul>
          </div>);
      })}
    </details>);
}

const AGENT_PR_PROMPT = (path: string) => `Open the V19 deployment checks workflow as a pull request in <owner/repository>. Read it with read_deployment_checks_workflow, then create a branch, commit it to ${path}, and open a pull request into the default branch. Explain which checks it runs.`;

/** The governed way to add the workflow to a repository: the desktop Agent proposes branch, commit and PR, each approved by a person. */
function AgentPullRequestPrompt({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const text = AGENT_PR_PROMPT(path);
  return (
    <div className="mt-3 rounded-lg border border-white/8 p-3 text-xs">
      <p className="text-zinc-200">Have the Agent open it as a pull request</p>
      <p className="mt-1 leading-5 text-zinc-400">In the desktop app, ask the Agent with the prompt below and put your repository in place of the placeholder. It reads this workflow, then proposes a branch, a commit and a pull request; each one waits for a person&apos;s approval, like any other change.</p>
      <pre className="mt-2 whitespace-pre-wrap rounded-md bg-black/40 p-2 font-mono text-[12px] text-zinc-300">{text}</pre>
      <button type="button" className="cockpit-btn mt-2" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false)); }}>{copied ? "Copied" : "Copy prompt"}</button>
    </div>
  );
}

/** "spec.metric: Too small: expected string to have >=1 characters" → "Metric is required." */
function friendlyIssue(issue: string, kind: keyof typeof FIELDS): string {
  const sep = issue.indexOf(": ");
  if (sep < 0) return issue;
  const path = issue.slice(0, sep); const message = issue.slice(sep + 2);
  const name = path.replace(/^spec\./, "");
  const label = FIELDS[kind]?.find((f) => f.name === name)?.label ?? (name === "name" ? "Name" : name === "key" ? "Key" : null);
  if (!label) return issue;
  if (/too small: expected string to have >=1 characters|required/i.test(message)) return `${label} is required.`;
  return `${label}: ${message}`;
}

const SEVERITY_CHIP: Record<string, string> = {
  critical: "border-rose-400/40 bg-rose-500/15 text-rose-200",
  high: "border-rose-400/30 bg-rose-500/10 text-rose-200",
  medium: "border-white/15 bg-white/5 text-zinc-200",
  low: "border-white/10 bg-white/5 text-zinc-300",
  note: "border-white/10 bg-white/5 text-zinc-400",
};

/** A SARIF scan: one sentence on whether it blocks, the deciding findings first, and a ready allow line for owners and admins. */
export function SarifFindings({ sarif, status, statusReason, spec, canEdit }: { sarif: SarifResultView; status: string; statusReason?: string; spec: Record<string, unknown>; canEdit: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const limits = { maxCritical: typeof spec.maxCritical === "number" ? spec.maxCritical : 0, maxHigh: typeof spec.maxHigh === "number" ? spec.maxHigh : 0 };
  const headline = sarifHeadline({ status, statusReason, counted: sarif.counted ?? null, limits, newOnly: sarif.newOnly });
  const findings = orderFindings(sarif.findings);
  const copy = (fingerprint: string) => {
    const text = allowLine(fingerprint, new Date());
    const done = navigator.clipboard?.writeText(text);
    if (!done) { setCopyFailed(true); return; }
    void done.then(() => { setCopied(fingerprint); setCopyFailed(false); }, () => setCopyFailed(true));
  };
  return (
    <div className="mt-1 text-xs" data-testid="sarif-findings">
      {headline && <p className={statusReason === "over_findings_limit" || status === "failed" ? "text-rose-200" : status === "passed" ? "text-zinc-200" : "text-amber-200"}>{headline}</p>}
      <p className="text-zinc-400">{sarif.summary}</p>
      {findings.length > 0 && <ul className="mt-1 space-y-1">{findings.map((f) => (
        <li key={f.fingerprint} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-300">
          <span className={`rounded border px-1.5 py-px ${SEVERITY_CHIP[f.severity] ?? SEVERITY_CHIP.note}`}>{f.severity}</span>
          <span>{f.ruleId}</span>
          <span className="text-zinc-400">{findingWhere(f)}</span>
          {f.new === true && <span className="text-zinc-400">new</span>}
          {f.new === false && <span className="text-zinc-500">seen before</span>}
          {f.allowed && <span className="text-zinc-500">allowed</span>}
          {findingBlocks(f) && <span className="text-rose-300">counts toward the limit</span>}
          <code className="text-zinc-500">{f.fingerprint}</code>
          {canEdit && findingBlocks(f) && <button type="button" className="underline underline-offset-2" onClick={() => copy(f.fingerprint)}>{copied === f.fingerprint ? "Copied. Paste it into Allowed findings and add your reason" : "Copy allow line"}</button>}
        </li>))}</ul>}
      {copyFailed && <p className="mt-1 text-amber-300">Copying didn't work here. Copy the fingerprint by hand.</p>}
    </div>);
}
