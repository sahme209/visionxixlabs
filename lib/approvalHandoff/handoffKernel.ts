/**
 * Approval hand-off: "approve it for me when it's ready".
 *
 * An approver who would otherwise sit and wait hands their approval of a deploy to the V19 Agent. The
 * Agent approves it for them, and only them, at the moment every condition holds, and records it as
 * "approved by the V19 Agent on behalf of <person>". It is that person's approval, never a second person.
 *
 * Pure kernel: no I/O and no clock (the caller passes `now`). handoffServer.ts reads the facts and acts.
 *
 * Two kinds of hand-off:
 *   - request:  one waiting deploy approval. The approver looked at it; the Agent waits for the facts.
 *               What the change reached when they handed it over is kept, and anything new that raises
 *               the risk hands it straight back to them.
 *   - standing: deploy requests to one environment (optionally one repository), waiting now or later, for at most 7
 *               days and at most 20 deploys, within limits the approver set (diff size, migrations).
 *               Nobody looked at those changes yet, so a request outside the limits is left for a person.
 *
 * Hard rules (the doctrine; the server enforces each one again):
 *   - deploy approvals of a commit only. Never an emergency bypass, a merge or a governed change.
 *   - never one's own request: handing it over can't turn into approving your own change.
 *   - the approver must still be allowed to approve when the Agent acts (role, approver group, and the
 *     "someone who wrote the change can't approve it" rule are checked again by the approval itself).
 *   - a rule that needs two or more approvals always keeps at least one person deciding live: the
 *     Agent adds at most required − 1 approvals to one request.
 *   - an environment marked "approvals need a fresh tap" takes no hand-offs, and an admin can switch the
 *     whole feature off (it is off until they switch it on).
 *   - a fact V19 cannot read is "not known" and the Agent waits. It never approves on a guess, and it
 *     never rejects: the worst it does is hand the decision back.
 */

export const HANDOFF_ID_PREFIX = "aho_";
export const STANDING_MAX_DAYS = 7;
export const STANDING_MAX_USES = 20;
export const STANDING_DEFAULT_MAX_FILES = 30;
export const STANDING_MAX_FILES_CAP = 500;
export const NOTE_MIN = 3;
export const NOTE_MAX = 500;
/** An environment carrying this tag takes no hand-offs: every approval there is a live decision. */
export const FRESH_TAP_TAG = "approvals:fresh-tap";

export type HandoffScope = "request" | "standing";
export type HandoffStatus = "active" | "used" | "ended" | "revoked" | "expired";

export interface StandingLimits {
  /** Largest diff (files changed since what is live) the Agent may approve. */
  maxFiles: number;
  /** A database migration that Roll back can't undo cleanly ("needs a plan") may go through. Off by default. */
  allowMigrations: boolean;
}

export const CONDITION_KEYS = ["approver", "checks", "guard", "watch", "window", "risk"] as const;
export type ConditionKey = (typeof CONDITION_KEYS)[number];
export const CONDITION_TITLE: Record<ConditionKey, string> = {
  approver: "You can still approve it",
  checks: "Its checks passed",
  guard: "Production guard is clear",
  watch: "Watch shows nothing failing",
  window: "The change window is open",
  risk: "Nothing riskier than what you agreed to",
};

/** met: holds. wait: not yet (checks running, window closed). not_known: V19 couldn't read it. n_a: doesn't apply here. back: hand it back to the person. */
export type ConditionStatus = "met" | "wait" | "not_known" | "not_applicable" | "back";
export interface ConditionState { key: ConditionKey; status: ConditionStatus; why: string }

/** What the server read for one request at one moment. `null` means V19 could not read it. */
export interface HandoffFacts {
  checks: { total: number; passed: number; failed: number; missing: number } | null;
  /** null = guard off for this environment. */
  guard: { verdict: "clear" | "blocked" | "unknown"; why: string | null } | null | "unreadable";
  watch: { services: number; failing: string[]; degraded: string[] } | null;
  window: { open: true } | { open: false; reason: "outside_window" | "freeze"; freezeReason?: string; nextOpen: string | null } | null;
  /** Risk compared with the hand-off: sentences for anything new or over the limit. null = couldn't read. */
  risk: { newRisk: string[]; overLimit: string[] } | null;
}

export type HandoffVerdict =
  | { act: "approve"; conditions: ConditionState[] }
  | { act: "wait"; conditions: ConditionState[]; headline: string }
  /** For a request hand-off: give it back to the person. For a standing hand-off: leave this request for a person. */
  | { act: "back"; conditions: ConditionState[]; headline: string };

function plural(n: number, one: string) { return `${n} ${one}${n === 1 ? "" : "s"}`; }

/** Pure: turn the facts into the six conditions and one decision. Approves only when nothing waits or is unknown. */
export function evaluateHandoff(f: HandoffFacts): HandoffVerdict {
  const c: ConditionState[] = [{ key: "approver", status: "met", why: "Checked again by the approval itself when the Agent acts." }];

  if (!f.checks) c.push({ key: "checks", status: "not_known", why: "V19 couldn't read this commit's check results." });
  else if (f.checks.total === 0) c.push({ key: "checks", status: "not_applicable", why: "This workspace has no blocking checks set up." });
  else if (f.checks.failed > 0) c.push({ key: "checks", status: "wait", why: `${plural(f.checks.failed, "check")} failed on this commit. The Agent waits in case a re-run passes.` });
  else if (f.checks.missing > 0) c.push({ key: "checks", status: "wait", why: `${f.checks.passed} of ${f.checks.total} checks passed; ${f.checks.missing} still running or not reported.` });
  else c.push({ key: "checks", status: "met", why: `All ${plural(f.checks.total, "check")} passed on this commit.` });

  if (f.guard === "unreadable") c.push({ key: "guard", status: "not_known", why: "V19 couldn't read the production guard." });
  else if (f.guard === null) c.push({ key: "guard", status: "not_applicable", why: "The production guard isn't on for this environment." });
  else if (f.guard.verdict === "clear") c.push({ key: "guard", status: "met", why: "All four guard rules hold." });
  else if (f.guard.verdict === "unknown") c.push({ key: "guard", status: "not_known", why: f.guard.why ?? "The guard can't read one of its facts." });
  else c.push({ key: "guard", status: "wait", why: f.guard.why ?? "The guard is holding deploys here." });

  if (!f.watch) c.push({ key: "watch", status: "not_known", why: "V19 couldn't read Watch for this environment." });
  else if (f.watch.services === 0) c.push({ key: "watch", status: "not_applicable", why: "No Watch service checks this environment." });
  else if (f.watch.failing.length) c.push({ key: "watch", status: "wait", why: `Failing now: ${f.watch.failing.slice(0, 3).join(", ")}.` });
  else if (f.watch.degraded.length) c.push({ key: "watch", status: "wait", why: `Degraded now: ${f.watch.degraded.slice(0, 3).join(", ")}.` });
  else c.push({ key: "watch", status: "met", why: `${plural(f.watch.services, "service")} healthy or still gathering data.` });

  if (!f.window) c.push({ key: "window", status: "not_known", why: "V19 couldn't read this environment's change window." });
  else if (f.window.open) c.push({ key: "window", status: "met", why: "Deploys are allowed here now." });
  else c.push({ key: "window", status: "wait", why: f.window.reason === "freeze" ? `Frozen${f.window.freezeReason ? ` (${f.window.freezeReason})` : ""}${f.window.nextOpen ? `; opens again ${f.window.nextOpen}` : ""}.` : `Outside the change window${f.window.nextOpen ? `; opens ${f.window.nextOpen}` : ""}.` });

  if (!f.risk) c.push({ key: "risk", status: "not_known", why: "V19 couldn't read what this change reaches." });
  else if (f.risk.newRisk.length) c.push({ key: "risk", status: "back", why: f.risk.newRisk.slice(0, 3).join(" ") });
  else if (f.risk.overLimit.length) c.push({ key: "risk", status: "back", why: f.risk.overLimit.slice(0, 3).join(" ") });
  else c.push({ key: "risk", status: "met", why: "Nothing new or over your limits in what it reaches." });

  const back = c.find((x) => x.status === "back");
  if (back) return { act: "back", conditions: c, headline: back.why };
  const blocking = c.find((x) => x.status === "wait" || x.status === "not_known");
  if (blocking) return { act: "wait", conditions: c, headline: `${blocking.status === "not_known" ? "Not known yet" : "Waiting"}: ${CONDITION_TITLE[blocking.key].toLowerCase()}. ${blocking.why}` };
  return { act: "approve", conditions: c };
}

/** The reason recorded with the approval, in the approver's name: their own words, then what held. */
export function handoffApprovalNote(input: { personNote: string; conditions: readonly ConditionState[] }): string {
  const held = input.conditions.filter((c) => c.status === "met").map((c) => CONDITION_TITLE[c.key].toLowerCase());
  const skipped = input.conditions.filter((c) => c.status === "not_applicable").map((c) => c.key);
  const text = `${input.personNote.trim()} — approved for them by the V19 Agent once ${held.join(", ")}${skipped.length ? ` (not set up here: ${skipped.join(", ")})` : ""}.`;
  return text.slice(0, 2000);
}

/** One line per condition for evidence ("met: Its checks passed — All 3 checks passed on this commit."). */
export function conditionLines(conditions: readonly ConditionState[]): string[] {
  return conditions.map((c) => `${c.status}: ${CONDITION_TITLE[c.key]} — ${c.why}`.slice(0, 300));
}

// ── Granting ────────────────────────────────────────────────────────────────

export type GrantRefusal =
  | "handoffs_off" | "note_required" | "request_not_found" | "request_not_pending" | "own_request" | "deploys_only"
  | "not_a_commit" | "fresh_tap_required" | "not_an_approver" | "already_approved_by_you" | "already_handed_off"
  | "environment_not_found" | "invalid_days" | "invalid_uses" | "invalid_limits" | "request_expired";

export const GRANT_REFUSAL_TEXT: Record<GrantRefusal, string> = {
  handoffs_off: "Handing approvals to the Agent is switched off in this workspace. An owner or admin can switch it on in the cockpit under Governance → Agent hand-offs.",
  note_required: "Add a short reason. It's recorded with your name on the approval.",
  request_not_found: "That approval request no longer exists.",
  request_not_pending: "That request isn't waiting for a decision any more.",
  own_request: "You can't hand over your own request: the Agent would be approving your own change.",
  deploys_only: "Only deploy approvals can be handed to the Agent. Emergency bypasses and merges need a person each time.",
  not_a_commit: "Only deploys of a commit can be handed over. Secret and flag changes need a person.",
  fresh_tap_required: "This environment needs a live decision for every approval, so it can't be handed over.",
  not_an_approver: "You can't approve deploys to this environment, so you can't hand that approval over.",
  already_approved_by_you: "You already approved it.",
  already_handed_off: "You already handed this over to the Agent.",
  environment_not_found: "That environment no longer exists.",
  invalid_days: `A standing hand-off lasts 1 to ${STANDING_MAX_DAYS} days.`,
  invalid_uses: `A standing hand-off covers 1 to ${STANDING_MAX_USES} deploys.`,
  invalid_limits: `The diff limit must be 1 to ${STANDING_MAX_FILES_CAP} files.`,
  request_expired: "That request has expired.",
};

export interface RequestFacts { kind: string; status: string; requestedBy: string; repositoryFullName: string; expiresAt: Date; approvals: ReadonlyArray<{ userId: string }> }

/** Pure: may this person hand over this one request? Returns the refusal, or null. */
export function requestGrantRefusal(input: { switchOn: boolean; userId: string; mayApprove: boolean; freshTap: boolean; note: string; request: RequestFacts | null; alreadyHanded: boolean; now: Date }): GrantRefusal | null {
  if (!input.switchOn) return "handoffs_off";
  const r = input.request;
  if (!r) return "request_not_found";
  if (r.kind !== "deploy") return "deploys_only";
  if (r.repositoryFullName.startsWith("change:")) return "not_a_commit";
  if (r.status !== "pending") return "request_not_pending";
  if (r.expiresAt <= input.now) return "request_expired";
  if (r.requestedBy === input.userId) return "own_request";
  if (input.freshTap) return "fresh_tap_required";
  if (!input.mayApprove) return "not_an_approver";
  if (r.approvals.some((a) => a.userId === input.userId)) return "already_approved_by_you";
  if (input.alreadyHanded) return "already_handed_off";
  if (input.note.trim().length < NOTE_MIN) return "note_required";
  return null;
}

/** Pure: validate a standing hand-off. */
export function standingGrantRefusal(input: { switchOn: boolean; environmentFound: boolean; mayApprove: boolean; freshTap: boolean; note: string; days: unknown; maxUses: unknown; maxFiles: unknown }): GrantRefusal | null {
  if (!input.switchOn) return "handoffs_off";
  if (!input.environmentFound) return "environment_not_found";
  if (input.freshTap) return "fresh_tap_required";
  if (!input.mayApprove) return "not_an_approver";
  if (typeof input.days !== "number" || !Number.isInteger(input.days) || input.days < 1 || input.days > STANDING_MAX_DAYS) return "invalid_days";
  if (typeof input.maxUses !== "number" || !Number.isInteger(input.maxUses) || input.maxUses < 1 || input.maxUses > STANDING_MAX_USES) return "invalid_uses";
  if (typeof input.maxFiles !== "number" || !Number.isInteger(input.maxFiles) || input.maxFiles < 1 || input.maxFiles > STANDING_MAX_FILES_CAP) return "invalid_limits";
  if (input.note.trim().length < NOTE_MIN) return "note_required";
  return null;
}

/**
 * Pure: may the Agent add one more hand-off approval to this request? A rule needing two or more approvals
 * keeps at least one live decision: at most required − 1 approvals on one request come from hand-offs.
 */
export function roomForHandoffApproval(input: { required: number; approvals: ReadonlyArray<{ byAgent?: boolean }> }): boolean {
  const byAgent = input.approvals.filter((a) => a.byAgent === true).length;
  if (input.required <= 1) return byAgent === 0;
  return byAgent < input.required - 1;
}

/** Pure: does a standing hand-off cover this request? */
export function standingCovers(h: { environmentId: string; repositoryFullName: string | null; grantedBy: string }, r: { environmentId: string; repositoryFullName: string; requestedBy: string; kind: string }): boolean {
  if (r.kind !== "deploy" || r.repositoryFullName.startsWith("change:")) return false;
  if (r.requestedBy === h.grantedBy) return false;
  if (h.environmentId !== r.environmentId) return false;
  return !h.repositoryFullName || plainRepo(h.repositoryFullName) === plainRepo(r.repositoryFullName);
}

export function plainRepo(name: string): string {
  return name.replace(/^(github|forgejo|gitlab):/, "").toLowerCase();
}

export function parseLimits(raw: unknown): StandingLimits {
  const o = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const maxFiles = typeof o.maxFiles === "number" && Number.isInteger(o.maxFiles) && o.maxFiles >= 1 && o.maxFiles <= STANDING_MAX_FILES_CAP ? o.maxFiles : STANDING_DEFAULT_MAX_FILES;
  return { maxFiles, allowMigrations: o.allowMigrations === true };
}

// ── Risk, from Reach ────────────────────────────────────────────────────────

/** The parts of a Reach picture the risk rule compares (lib/reach/reach.ts ReachData). */
export interface RiskPicture {
  apps: ReadonlyArray<{ id: string; name: string; liveCommit: string | null }>;
  customers: ReadonlyArray<{ key: string; value: string }>;
  secrets: ReadonlyArray<{ name: string }>;
  code: {
    state: "read" | "unavailable" | "not_applicable"; files: number; rollback: "likely_clean" | "needs_plan" | null;
    /** Reach's change reviews and their verdicts ("stop" | "look" | "routine" | "not_checked"). Absent in pictures kept before the reviews counted. */
    reviews?: ReadonlyArray<{ name: string; verdict: string }>;
    /** Reviews V19 tried and could not run this time. */
    reviewsFailed?: ReadonlyArray<string>;
  };
  history: ReadonlyArray<{ id: string; outcome: string; incidents: ReadonlyArray<{ title: string; reportedAt: string }> }>;
}

const BAD = new Set(["incident", "rolled_back", "failed", "health_failed"]);
const REVIEW_WORD: Record<string, string> = { stop: "policy says stop", look: "worth a look", not_checked: "not checked" };
const reviewRank = (verdict: string) => (verdict === "stop" ? 3 : verdict === "look" ? 2 : verdict === "not_checked" ? 1 : 0);
const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "nothing");

/**
 * Pure, request hand-offs: what raises the risk since the approver handed it over. Anything here hands the
 * decision back. A deploy that merely went out cleanly elsewhere doesn't count; what's live changing does,
 * because the change now lands on something the approver didn't see.
 */
export function newRiskSince(seen: RiskPicture, now: RiskPicture): string[] {
  const out: string[] = [];
  const pastIds = new Set(seen.history.map((h) => h.id));
  const freshBad = now.history.filter((h) => !pastIds.has(h.id) && BAD.has(h.outcome));
  if (freshBad.length) out.push(`A release here went badly since you handed it over (${freshBad[0].outcome.replace("_", " ")}).`);
  for (const h of now.history) {
    const was = seen.history.find((x) => x.id === h.id);
    if (!was) continue;
    if (!BAD.has(was.outcome) && BAD.has(h.outcome)) out.push(`An earlier release here is now ${h.outcome.replace("_", " ")}.`);
    else if (h.incidents.some((i) => !was.incidents.some((j) => j.reportedAt === i.reportedAt && j.title === i.title))) out.push("A new incident was reported on an earlier release here.");
  }
  for (const app of now.apps) {
    const was = seen.apps.find((a) => a.id === app.id);
    if (!was) out.push(`${app.name} now serves this environment.`);
    else if (was.liveCommit !== app.liveCommit) out.push(`${app.name} now runs ${short(app.liveCommit)}, not ${short(was.liveCommit)} as when you handed it over.`);
  }
  const labels = (p: RiskPicture) => new Set(p.customers.map((c) => `${c.key}:${c.value}`));
  const before = labels(seen);
  const added = [...labels(now)].filter((l) => !before.has(l));
  if (added.length) out.push(`It now reaches ${added.slice(0, 3).join(", ")}.`);
  const secretsBefore = new Set(seen.secrets.map((s) => s.name));
  const newSecrets = now.secrets.filter((s) => !secretsBefore.has(s.name));
  if (newSecrets.length) out.push(`It now gets ${plural(newSecrets.length, "more secret")}.`);
  if (seen.code.rollback !== "needs_plan" && now.code.rollback === "needs_plan") out.push("Its database change now needs a rollback plan.");
  if (seen.code.state === "read" && now.code.state === "read" && now.code.files > seen.code.files) out.push(`The diff grew from ${plural(seen.code.files, "file")} to ${plural(now.code.files, "file")}.`);
  // A change review that got worse (or appeared at "look" or "stop") is new risk. A picture kept before reviews counted compares nothing.
  if (seen.code.reviews) {
    for (const r of now.code.reviews ?? []) {
      const was = seen.code.reviews.find((x) => x.name === r.name);
      if (reviewRank(r.verdict) > Math.max(reviewRank(was?.verdict ?? "routine"), 1)) out.push(`The ${r.name} review now says: ${REVIEW_WORD[r.verdict] ?? r.verdict}.`);
    }
  }
  if (now.code.reviewsFailed?.length) out.push(`V19 could not run the ${now.code.reviewsFailed[0]} this time.`);
  // Dedupe: an app line and a history line can describe the same release.
  return [...new Set(out)];
}

/** Pure, standing hand-offs: why this unseen request is outside the approver's limits. Empty when it fits. */
export function overStandingLimits(now: RiskPicture, limits: StandingLimits): string[] {
  const out: string[] = [];
  if (now.code.state === "unavailable") out.push("V19 couldn't read the diff, so it can't check your size limit.");
  else if (now.code.state === "read" && now.code.files > limits.maxFiles) out.push(`The diff is ${plural(now.code.files, "file")}, over your limit of ${limits.maxFiles}.`);
  if (!limits.allowMigrations && now.code.rollback === "needs_plan") out.push("It changes the database in a way Roll back can't undo cleanly.");
  for (const r of now.code.reviews ?? []) if (r.verdict === "stop") out.push(`The ${r.name} review says the policy says stop.`);
  if (now.code.reviewsFailed?.length) out.push(`V19 could not run the ${now.code.reviewsFailed[0]}, so it can't say what the change brings.`);
  const last = now.history[0];
  if (last && BAD.has(last.outcome)) out.push(`The last release here ${last.outcome.replace("_", " ")}.`);
  return out;
}

// ── Presentation ────────────────────────────────────────────────────────────

export interface HandoffView {
  id: string; scope: HandoffScope; status: HandoffStatus;
  grantedBy: string; grantedByName: string | null;
  environmentId: string; environment: string | null; repositoryFullName: string | null;
  requestId: string | null; commitSha: string | null;
  note: string; maxUses: number; uses: number; limits: StandingLimits | null;
  createdAt: string; expiresAt: string;
  lastCheckAt: string | null; headline: string | null; conditions: ConditionState[];
  endedReason: string | null; endedAt: string | null;
}

/** One sentence for a hand-off's state, for lists. */
export function handoffLine(v: Pick<HandoffView, "scope" | "status" | "headline" | "uses" | "maxUses" | "endedReason" | "lastCheckAt">): string {
  if (v.status === "used") return v.scope === "request" ? "The Agent approved it for you." : `Used for all ${v.maxUses} deploys.`;
  if (v.status === "revoked") return "Taken back.";
  if (v.status === "expired") return "Ran out of time before everything held.";
  if (v.status === "ended") return v.endedReason ?? "Handed back to you.";
  if (v.scope === "standing") return `${v.uses} of ${v.maxUses} deploys approved so far.${v.headline ? ` Latest: ${v.headline}` : ""}`;
  if (!v.lastCheckAt) return "Handed over. The Agent checks within a few minutes.";
  return v.headline ?? "Checking.";
}

/** The error codes of decideDeployApproval that mean the approver can no longer approve: the hand-off ends. */
export const DECIDE_ENDS_HANDOFF: ReadonlySet<string> = new Set([
  "not_in_approver_group", "workspace_admin_required", "approver_rule_changed", "approver_wrote_change", "self_approval_forbidden",
  "request_not_pending", "request_expired", "request_not_found", "already_approved_by_you",
]);

export function decideEndReason(error: string): string {
  switch (error) {
    case "not_in_approver_group": return "You're no longer in this environment's approver group, so the Agent stopped.";
    case "workspace_admin_required": return "You're no longer an owner or admin, so the Agent stopped.";
    case "approver_rule_changed": return "Who approves this environment changed, so the Agent handed it back.";
    case "approver_wrote_change": return "You worked on this change and this environment needs someone who didn't, so the Agent handed it back.";
    case "already_approved_by_you": return "You approved it yourself.";
    case "request_expired": return "The request expired.";
    default: return "The request was decided or closed before everything held.";
  }
}
