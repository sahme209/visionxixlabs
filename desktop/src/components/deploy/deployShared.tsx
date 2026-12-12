/**
 * Shared by Settings → Environments (configuration) and the Deployments tab's Deploy area (starting
 * deployments): environment shape, who may deploy, change-window wording and readiness notes.
 */
import type { ReactNode } from "react";
import { evaluateChangeWindow, formatInRuleZone, parseChangeWindowRule } from "../../../../lib/releaseops/environmentChangeWindow";
import { BYPASS_REASON_MIN_LENGTH } from "../../../../lib/releaseops/bypassReason";
import type { DatabaseChangeEvidence, SbomChange, VerifiedDesktopIdentity } from "../../lib/desktopClient";
import { humanError } from "../../lib/errorMessages";
import { checkKindLabel } from "../../lib/releaseLabels";

export { BYPASS_REASON_MIN_LENGTH };

export interface EnvironmentListItem {
  id: string; slug: string; name: string; tier: string; displayOrder: number; hasApprovalPolicy: boolean; tags?: string[]; changeWindowRule?: unknown;
  /** Set when the environment belongs to an archived tenant: it takes no new deployments. */
  archivedTenant?: string | null;
}

export function authorityFor(identity: VerifiedDesktopIdentity) {
  const canAdminister = identity.kind === "api_key" || identity.role === "owner" || identity.role === "admin";
  return { canAdminister, canDeploy: canAdminister || identity.capabilities.includes("deploy:execute"), role: identity.role };
}

/** Human summary of whether deployments are allowed right now. */
export function windowStatusText(stored: unknown, now: Date): string {
  const parsed = parseChangeWindowRule(stored);
  if (parsed.kind === "unreadable") return "The saved rule cannot be read, so deployments here are refused until it is fixed.";
  const d = evaluateChangeWindow(parsed, now);
  const zone = parsed.kind === "rule" ? parsed.rule.timeZone : undefined;
  const when = (iso: string | null) => formatInRuleZone(iso, zone);
  if (d.open) return d.reason === "no_rule" ? "No window set: deployments are allowed at any time." : `Open now${d.closesAt ? ` until ${when(d.closesAt)}` : ""}.`;
  if (d.reason === "freeze") return `Frozen: ${d.freezeReason}, until ${when(d.freezeEndsAt)}.${d.nextOpen ? ` Next opening ${when(d.nextOpen.startUtc)}.` : ""}`;
  return `Closed now.${d.nextOpen ? ` Next opening ${when(d.nextOpen.startUtc)}.` : " No opening in the next 31 days."}`;
}

/** "Frozen until …" for an environment row when a freeze (started here, in the CLI or on the web) is in force now. */
export function activeFreezeLabel(stored: unknown, now: Date): string | null {
  const parsed = parseChangeWindowRule(stored);
  if (parsed.kind !== "rule") return null;
  const d = evaluateChangeWindow(parsed, now);
  if (d.open || d.reason !== "freeze") return null;
  return `Frozen until ${formatInRuleZone(d.freezeEndsAt, parsed.rule.timeZone)}`;
}

/** Plain refusal text for a deploy dispatch, shared by the single-environment deploy and ring deploys. */
const REFUSALS: Record<string, string> = {
  deploy_approval_required: "This environment needs approval from its approvers before this commit can be deployed. Request approval below; after it's approved, deploy again. Nothing was dispatched.",
  deployment_outcome_unknown: "Deployment outcome unconfirmed. The provider may have accepted it; its hold is retained. Review the external outcome before retrying.",
  deployment_already_in_progress: "This deployment is still in progress or awaiting outcome verification. Its hold prevents another dispatch.",
  deployment_checks_blocking: "Blocking deployment checks have not passed for this commit: an earlier-stage check has no passing result, or a Verify check failed after an earlier deploy. Fix and rerun them, or review them in Control → Checks. Nothing was dispatched.",
  previous_ring_not_deployed: "This environment is in a later ring. Deploy this commit successfully to an environment in the previous ring first. Nothing was dispatched.",
  stability_warning_active: "Recent releases are failing far more often than usual, so production deployments need a reason. Enter it below and deploy again. Nothing was dispatched.",
  error_budget_exhausted: "A production service has spent its whole error budget, so feature deployments are paused until it recovers. Ship the reliability fix through the audited emergency bypass, or wait. Nothing was dispatched.",
  slo_storage_unavailable: "This environment's error budget could not be read, so nothing was dispatched. Try again shortly.",
  outside_change_window: "This environment's change window is closed right now. Its next opening is shown under the environment's change window. Nothing was dispatched.",
  deployment_freeze_active: "A deployment freeze is active for this environment. Nothing was dispatched; production emergencies can use the audited bypass.",
  change_window_unreadable: "This environment's change window rule cannot be read, so deployments are refused until an admin fixes it in Settings. Nothing was dispatched.",
  ring_gate_unavailable: "Ring tags could not be checked, so nothing was dispatched. Try again shortly.",
  deployment_checks_unavailable: "Deployment checks could not be read, so nothing was dispatched. Try again shortly.",
  github_not_connected: "Connect the V19 GitHub App to this workspace (Settings → Integrations → GitHub) before deploying. Nothing was dispatched.",
  deployment_target_not_configured: "This environment has no deployment target yet. Add one under Settings → Environments. Nothing was dispatched.",
  production_bypass_forbidden: "Only owners and admins can use the emergency production bypass. Nothing was dispatched.",
  environment_outside_role: "Your role doesn't cover this environment. Ask an owner or admin to add it to your role. Nothing was dispatched.",
  role_scope_unavailable: "V19 couldn't read which environments your role covers. Nothing was dispatched; try again in a minute.",
  production_bypass_reason_required: `Enter a reason of at least ${BYPASS_REASON_MIN_LENGTH} characters for the emergency bypass. Nothing was dispatched.`,
  production_bypass_only: "The emergency bypass is only for production environments. Nothing was dispatched.",
  production_bypass_audit_unavailable: "The emergency bypass could not be recorded in the audit log, so nothing was dispatched. Try again shortly.",
  environment_not_found: "This environment no longer exists. Refresh the environment list. Nothing was dispatched.",
  ecs_workflow_missing: "This repository doesn't have the deploy workflow this environment runs (axiom-deploy-aws-ecs.yml). Check readiness to pick one of the repository's own workflows. Nothing was dispatched.",
  dispatch_failed: "GitHub didn't accept the deployment workflow run. Check the workflow file and the GitHub App's access to the repository, then try again.",
  branch_policy_promotion_artifact_unverified: "This branch must be promoted from an earlier environment, and the build from that environment couldn't be verified. Deploy it there first. Nothing was dispatched.",
  invalid_payload: "The deployment request was incomplete. Update V19 to the latest version and try again. Nothing was dispatched.",
  idempotency_key_required: "The deployment request was incomplete. Update V19 to the latest version and try again. Nothing was dispatched.",
  governance_execution_coverage_unavailable: "V19 could not confirm the GitHub connection and workspace controls for this deployment, so nothing was dispatched. Check the GitHub App connection and try again.",
};
export function deployRefusalMessage(error: string, changeWindowRule?: unknown, now: Date = new Date()): string {
  // A freeze refusal names the freeze and when it ends, read from the environment's own rule.
  if (error === "deployment_freeze_active" && changeWindowRule !== undefined) {
    const parsed = parseChangeWindowRule(changeWindowRule);
    const d = parsed.kind === "rule" ? evaluateChangeWindow(parsed, now) : null;
    if (d && !d.open && d.reason === "freeze") {
      return `Deployments to this environment are frozen ("${d.freezeReason}") until ${formatInRuleZone(d.freezeEndsAt, parsed.kind === "rule" ? parsed.rule.timeZone : undefined)}. Nothing was dispatched; production emergencies can use the audited bypass.`;
    }
  }
  return REFUSALS[error] ?? humanError(error, "V19 refused this deployment. Nothing was dispatched.");
}

/** A labelled card, matching Settings' grouped rows. */
export function DeployGroup({ label, children, id, collapsible, hint }: { label: string; children: ReactNode; id?: string; /** Closed by default: rarely used tools stay one line until opened. */ collapsible?: boolean; hint?: string }) {
  if (collapsible) return <section id={id} aria-label={label} className="mb-4"><details className="deploy-group-collapsible overflow-hidden rounded-lg border border-white/5 bg-white/1.5"><summary className="cursor-pointer px-4 py-2.5 text-xs text-zinc-300">{label}{hint && <span className="ml-2 text-zinc-500">{hint}</span>}</summary><div className="border-t border-white/5">{children}</div></details></section>;
  return <section id={id} aria-label={label} className="mb-4"><p className="mb-2 text-xs text-zinc-500">{label}</p><div className="overflow-hidden rounded-lg border border-white/5 bg-white/1.5">{children}</div></section>;
}

export function BlockingChecksNote({ checks, commit, bypass }: { checks: Array<{ key: string; name: string; kind: string; stage: string; enforced: boolean }> | "unavailable" | null; commit: string | null; bypass: boolean }) {
  if (checks === null) return null;
  if (checks === "unavailable") return <p className="mt-3 text-[12px] text-amber-300">Deployment checks could not be read. Dispatch is refused until they can be checked.</p>;
  if (checks.length === 0) return null;
  const stageName = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.02] p-3 text-[12px] text-zinc-300" aria-label="Blocking deployment checks">
      <p>{bypass ? "The emergency bypass skips these blocking checks; the bypass is audited." : <>Before dispatch, these blocking checks must have passed {commit ? <>for <span className="font-mono">{commit.slice(0, 12)}</span></> : "for the source commit"} within the last 72 hours:</>}</p>
      <ul className="mt-2 space-y-1">{checks.map((c) => <li key={c.key}><span className="text-zinc-100">{c.name}</span> <span className="text-zinc-500">· {stageName(c.stage)} · {checkKindLabel(c.kind)}{c.enforced ? "" : " · not enforced yet"}</span></li>)}</ul>
    </div>);
}

/** Advisory: what this image deploy changes in the software bill of materials. Never changes readiness. */
export function SbomChangeNote({ change }: { change: SbomChange }) {
  if (change.status !== "ready") {
    const text = change.status === "first_release" ? "Components: this is the first image release here, so there is nothing to compare." : change.status === "not_reported" ? "Components: CI didn't send a bill of materials for one of the builds, so changes can't be shown." : "Components couldn't be compared right now.";
    return <p className="mt-2 text-[12px] text-zinc-400">{text}</p>;
  }
  const label = (c: { name: string; ecosystem: string | null }) => `${c.ecosystem ? `${c.ecosystem}/` : ""}${c.name}`;
  return (
    <details className="mt-2 rounded-lg border border-white/8 px-3 py-2 text-[12px] text-zinc-300">
      <summary className="cursor-pointer">Components vs running release: {change.added} added, {change.removed} removed, {change.changed} changed, {change.unchanged} unchanged</summary>
      <ul className="mt-2 space-y-0.5 font-mono text-[12px] text-zinc-400">
        {change.detail.added.map((c) => <li key={`a${label(c)}${c.version}`}>+ {label(c)} {c.version}</li>)}
        {change.detail.removed.map((c) => <li key={`r${label(c)}${c.version}`}>− {label(c)} {c.version}</li>)}
        {change.detail.changed.map((c) => <li key={`c${label(c)}`}>~ {label(c)} {c.from} → {c.to}</li>)}
      </ul>
    </details>
  );
}

/** Advisory database-change evidence for the commit about to deploy. Never changes readiness. */
export function DatabaseChangesNote({ evidence }: { evidence: DatabaseChangeEvidence }) {
  const short = (sha: string) => sha.slice(0, 12);
  if (evidence.status === "detected") return (
    <div className="mt-3 rounded-lg border border-white/10 bg-white/4 p-3 text-[12px] text-amber-200" aria-label="Database changes">
      <p>This commit changes database migrations since the last successful deployment here (<span className="font-mono">{short(evidence.since)}</span>). Review the migration and its rollback before dispatching.</p>
      <ul className="mt-2 space-y-0.5 font-mono text-[12px] text-amber-100/90">{evidence.paths.slice(0, 10).map((p) => <li key={p}>{p}</li>)}{evidence.paths.length > 10 && <li>…and {evidence.paths.length - 10} more</li>}</ul>
      {evidence.truncated && <p className="mt-1 text-[12px] text-amber-200/80">The comparison lists at most 300 files, so more may have changed.</p>}
    </div>);
  const text = evidence.status === "none_detected" ? `No database migration files changed since the last successful deployment here (${short(evidence.since)})${evidence.truncated ? "; the comparison was truncated, so check large changes yourself" : ""}.`
    : evidence.status === "first_deployment" ? "First recorded deployment of this repository here, so database changes could not be compared."
    : evidence.status === "same_commit" ? "This commit is already the last successful deployment here."
    : "Database changes could not be compared for this commit.";
  return <p className="mt-3 text-[12px] text-zinc-400" aria-label="Database changes">{text}</p>;
}
