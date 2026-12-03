/**
 * Release gates shared by every deployment path (desktop dispatch and approved Agent actions), so an
 * Agent can never reach an environment by a route with fewer controls than a person has. Order:
 * change window and freezes, blocking deployment checks for this commit, then rings. Fails closed:
 * an unreadable store or rule blocks. The audited production emergency bypass is a desktop-only path
 * and is not offered here.
 */
import { evaluateChangeWindow, parseChangeWindowRule, type WindowDecision } from "./environmentChangeWindow";
import { readDeploymentCheckGate, type DeploymentCheckGateRepo } from "./deploymentCheckGateStore";
import { readRingGate, type RingGateRepo } from "./ringGate";

export type ReleaseGateBlock =
  | { ok: false; error: "change_window_unreadable"; detail: string }
  | ({ ok: false; error: "outside_change_window" | "deployment_freeze_active"; detail?: string } & Omit<Extract<WindowDecision, { open: false }>, "open">)
  | { ok: false; error: "deployment_checks_unavailable" | "ring_gate_unavailable" }
  | { ok: false; error: "deployment_checks_blocking"; blocked: unknown }
  | { ok: false; error: "previous_ring_not_deployed"; ring: number; previousRing: number; reason: string; detail?: string };
export type ReleaseGateOutcome = { ok: true } | ReleaseGateBlock;

/** Change window only (cheap, no provider work): run it before any GitHub call. */
export function changeWindowGate(changeWindowRuleJson: unknown, now: Date): ReleaseGateOutcome {
  const rule = parseChangeWindowRule(changeWindowRuleJson);
  if (rule.kind === "unreadable") return { ok: false, error: "change_window_unreadable", detail: rule.error };
  const decision = evaluateChangeWindow(rule, now);
  if (decision.open) return { ok: true };
  const { open: _open, ...rest } = decision;
  if (decision.reason === "freeze") return { ok: false, error: "deployment_freeze_active", detail: freezeRefusalDetail(decision.freezeReason, decision.freezeEndsAt), ...rest } as ReleaseGateBlock;
  return { ok: false, error: "outside_change_window", ...rest } as ReleaseGateBlock;
}

/** The refusal sentence for a freeze: what the freeze is and when it ends, so nobody has to look it up elsewhere. */
export function freezeRefusalDetail(reason: string, endsAtIso: string): string {
  const end = new Date(endsAtIso);
  const when = Number.isFinite(end.getTime()) ? `${end.toISOString().slice(0, 16).replace("T", " ")} UTC` : "an unknown time";
  return `Deployments to this environment are frozen ("${reason}") until ${when}. Nothing was dispatched.`;
}

/** Checks and rings for one resolved commit. */
export async function commitGates(repo: DeploymentCheckGateRepo & RingGateRepo, input: { organizationId: string; environmentId: string; repositoryFullName: string; commitSha: string; now: Date }): Promise<ReleaseGateOutcome> {
  const gate = await readDeploymentCheckGate(repo, { organizationId: input.organizationId, commitSha: input.commitSha, now: input.now });
  if (gate === "unavailable") return { ok: false, error: "deployment_checks_unavailable" };
  if (!gate.ok) return { ok: false, error: "deployment_checks_blocking", blocked: gate.blocked };
  const ring = await readRingGate(repo, input);
  if (ring === "unavailable") return { ok: false, error: "ring_gate_unavailable" };
  if (!ring.ok) return { ok: false, error: "previous_ring_not_deployed", ring: ring.ring, previousRing: ring.previousRing, reason: ring.reason, ...(ring.detail ? { detail: ring.detail } : {}) };
  return { ok: true };
}

const CHECK_BLOCK_REASON: Record<string, string> = { no_result: "no result reported for this commit", failed: "failed", stale_version: "reported against an older version of the check", expired: "its result expired" };
/** One readable sentence naming the blocking checks and what to do (readiness and refusals). */
export function describeBlockedChecks(blocked: unknown): string | undefined {
  if (!Array.isArray(blocked) || !blocked.length) return undefined;
  const items = (blocked as Array<{ name?: unknown; key?: unknown; stage?: unknown; reason?: unknown }>).slice(0, 4).map((b) => `${String(b.name ?? b.key ?? "a check")}${b.stage ? ` (${String(b.stage)})` : ""}: ${CHECK_BLOCK_REASON[String(b.reason)] ?? "not passed"}`);
  const more = blocked.length > 4 ? ` and ${blocked.length - 4} more` : "";
  return `Blocking checks not passed: ${items.join("; ")}${more}. Have CI report a passing result for this commit, or review the check in Control → Checks.`;
}
