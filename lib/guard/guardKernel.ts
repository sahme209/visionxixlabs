/**
 * Production guard, pure: no I/O.
 *
 * Most teams monitor production and react. The production guard turns the practices that keep teams out of incidents
 * into rules V19 enforces on a production environment, so a release that breaks one never goes out:
 *
 *   1. Watched      Every repository deployed here has a V19 Watch service with a working check that tells someone
 *                   (or rolls back) when a release fails. No release goes out that nobody is watching.
 *   2. Proven below The exact commit already ran, successfully, in an environment below production for the soak time
 *                   (30 minutes unless the environment says otherwise), and Watch there is not failing it.
 *   3. No fire      Production is not already failing: no Watch service failing here, no error budget burning at a
 *                   paging rate (fast or slow burn), no open high or critical incident. A fix may still go out with a
 *                   written reason (fix forward), which is audited; a rollback is never blocked by the guard.
 *   4. Someone on call  An on-call rotation with at least one person exists, so the alert reaches a human.
 *
 * Together with the existing gates (spent error budget stops releases, change windows and freezes, approvals) that
 * makes one production standard. Honesty rules: anything V19 cannot read is "unknown", and unknown blocks (a guard
 * that opens when its data is missing is not a guard). An audited emergency bypass still skips every rule, as it
 * skips the other gates. The guard lowers the chance of a bad release reaching customers; it never promises none will.
 *
 * Opt in per production environment with the tag `guard:strict`; `guard-soak:<minutes>` sets the soak (10 to 1440).
 * Round 12: `guard-coverage:on` (off by default) makes "someone is on call" also look ahead: the deploy is held while
 * the On-call forecast shows a critical or high page reaching nobody within the next COVERAGE_HOLD_HOURS.
 */

export const GUARD_TAG = "guard:strict";
export const SOAK_TAG_PREFIX = "guard-soak:";
export const DEFAULT_SOAK_MINUTES = 30;
/** Opt-in tag: hold deploys while the On-call forecast has a gap soon (round 12). */
export const COVERAGE_HOLD_TAG = "guard-coverage:on";
/** How far ahead the coverage hold looks: the first day is when a fresh release most often pages someone. */
export const COVERAGE_HOLD_HOURS = 24;
export const MIN_SOAK_MINUTES = 10;
export const MAX_SOAK_MINUTES = 1440;
/** A fix-forward reason must say what is being fixed. */
export const FIX_REASON_MIN_LENGTH = 20;

export const GUARD_RULES = ["watched", "proven_below", "no_fire", "someone_on_call"] as const;
export type GuardRule = (typeof GUARD_RULES)[number];

export const GUARD_RULE_TEXT: Record<GuardRule, { title: string; doctrine: string }> = {
  watched: { title: "Every release is watched", doctrine: "Nothing reaches production unless a V19 Watch check is watching it and will tell someone, or roll it back, when it fails." },
  proven_below: { title: "Proven below production first", doctrine: "The exact commit ran successfully in a lower environment for the soak time, and Watch there didn't fail it." },
  no_fire: { title: "Never deploy into a fire", doctrine: "While production is failing, burning its error budget or has an open serious incident, only rollbacks and stated fixes go out." },
  someone_on_call: { title: "Someone is on call", doctrine: "An on-call rotation with at least one person exists, so every alert reaches a human." },
};

export interface GuardPolicy { soakMinutes: number; /** Hold deploys while a critical or high page would reach nobody soon. */ coverageHold: boolean }

/** The guard policy of a production environment, or null when the guard is off (or the environment isn't production). */
export function guardPolicyFor(tags: readonly string[] | null | undefined, tier: string): GuardPolicy | null {
  if (tier !== "prod" || !Array.isArray(tags) || !tags.includes(GUARD_TAG)) return null;
  const t = tags.find((x) => x.startsWith(SOAK_TAG_PREFIX));
  const n = t ? Number(t.slice(SOAK_TAG_PREFIX.length)) : DEFAULT_SOAK_MINUTES;
  return { soakMinutes: Number.isInteger(n) && n >= MIN_SOAK_MINUTES && n <= MAX_SOAK_MINUTES ? n : DEFAULT_SOAK_MINUTES, coverageHold: tags.includes(COVERAGE_HOLD_TAG) };
}

/**
 * The environment's tags with the guard turned on (with this soak) or off. Other tags are kept in order. The coverage
 * hold keeps its current setting unless `coverageHold` says otherwise; switching the guard off removes it too.
 */
export function withGuardTags(tags: readonly string[], setting: { on: false } | { on: true; soakMinutes: number; coverageHold?: boolean }): string[] {
  const rest = tags.filter((t) => t !== GUARD_TAG && !t.startsWith(SOAK_TAG_PREFIX) && t !== COVERAGE_HOLD_TAG);
  if (!setting.on) return rest;
  const hold = setting.coverageHold ?? tags.includes(COVERAGE_HOLD_TAG);
  return [...rest, GUARD_TAG, ...(setting.soakMinutes === DEFAULT_SOAK_MINUTES ? [] : [`${SOAK_TAG_PREFIX}${setting.soakMinutes}`]), ...(hold ? [COVERAGE_HOLD_TAG] : [])];
}

/** Error budget target the guard sets when it is switched on for an environment with none (round 2). */
export const GUARD_DEFAULT_SLO_TAG = "slo:99.9";

/** Add the default `slo:` tag unless the environment already has a target; an existing target is never changed. */
export function withDefaultSlo(tags: readonly string[]): { tags: string[]; added: boolean } {
  if (tags.some((t) => t.startsWith("slo:"))) return { tags: [...tags], added: false };
  return { tags: [...tags, GUARD_DEFAULT_SLO_TAG], added: true };
}

export function soakValid(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= MIN_SOAK_MINUTES && n <= MAX_SOAK_MINUTES;
}

// ---------- facts ----------

export type WatchVerdictLike = "healthy" | "degraded" | "failing" | "unknown";

/** What V19 read about the environment. A field is null when it could not be read. */
export interface GuardFacts {
  now: Date;
  soakMinutes: number;
  /** The repository being deployed; null for the environment-wide view (no deploy in hand). */
  repositoryFullName: string | null;
  /** Watch services on this environment. */
  /**
   * `enabledChecks` counts address (HTTPS) checks; `enabledMetricChecks` counts metric and log checks, which judge each
   * release against the one before it (round 18). Either kind makes a service watched.
   */
  watch: Array<{ service: string; repositoryFullName: string; enabledChecks: number; enabledMetricChecks?: number; hostingLinked?: boolean; rollbackMode: string; verdict: WatchVerdictLike }> | null;
  /** Successful deployments of the commit to non-production environments; undefined when no commit is in hand. */
  proof?: Array<{ environment: string; completedAt: Date; watchVerdict: WatchVerdictLike | null }> | null;
  /** Error budget burn on this environment; "none" when it has no SLO. */
  burn: { fast: string[]; slow: string[] } | "none" | null;
  /** Open high or critical incidents tied to releases on this environment. */
  incidents: Array<{ title: string; severity: string }> | null;
  /** On-call rotations with at least one person. */
  staffedRotations: number | null;
  /**
   * Only when the coverage hold is on: stretches of the On-call forecast where a critical or high page would reach
   * nobody (`nobody`) or no escalation policy pages them (`no_policy`). Null when the forecast couldn't be worked out.
   */
  coverageGaps?: Array<{ kind: "nobody" | "no_policy"; from: Date; until: Date }> | null;
}

export type RuleStatus = "met" | "broken" | "unknown" | "not_applicable";
export interface RuleState { rule: GuardRule; status: RuleStatus; why: string; fix: string | null }

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const list = (xs: readonly string[]) => (xs.length <= 2 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const minutes = (ms: number) => Math.floor(ms / 60_000);

function watchedRule(f: GuardFacts): RuleState {
  const rule = "watched" as const;
  if (f.watch === null) return { rule, status: "unknown", why: "V19 couldn't read Watch services for this environment.", fix: "Try again in a minute. The guard holds deploys until it can check." };
  const relevant = f.repositoryFullName ? f.watch.filter((w) => sameRepo(w.repositoryFullName, f.repositoryFullName!)) : f.watch;
  if (!relevant.length) {
    return { rule, status: "broken", why: f.repositoryFullName ? `No V19 Watch service watches ${f.repositoryFullName} here.` : "No V19 Watch service watches this environment.", fix: "Add a Watch service with an HTTPS check in Watch, set to tell you or roll back." };
  }
  const blind = relevant.filter((w) => w.enabledChecks + (w.enabledMetricChecks ?? 0) === 0);
  if (blind.length) return { rule, status: "broken", why: `${list(blind.map((w) => w.service))} ${blind.length === 1 ? "has" : "have"} no check switched on.`, fix: blind.every((w) => w.hostingLinked) ? "In Watch, press Add V19 Hosting checks: they need no setup." : "Add or switch on an HTTPS check or a metric check for it in Watch." };
  const silent = relevant.filter((w) => w.rollbackMode === "off");
  if (silent.length) return { rule, status: "broken", why: `${list(silent.map((w) => w.service))} only shows a verdict; a failing release would tell nobody.`, fix: "In Watch, set it to tell you when a release fails, or to roll back." };
  return { rule, status: "met", why: `${list(relevant.map((w) => w.service))} ${relevant.length === 1 ? "is" : "are"} watched by ${watchedBy(relevant)} and will act on a failing release.`, fix: null };
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "2 address checks and 1 metric check": what watches the release, in plain words. */
export function watchedBy(services: ReadonlyArray<{ enabledChecks: number; enabledMetricChecks?: number }>): string {
  const address = services.reduce((n, w) => n + w.enabledChecks, 0);
  const metric = services.reduce((n, w) => n + (w.enabledMetricChecks ?? 0), 0);
  return list([...(address ? [plural(address, "address check")] : []), ...(metric ? [plural(metric, "metric check")] : [])]);
}

function provenRule(f: GuardFacts): RuleState {
  const rule = "proven_below" as const;
  if (f.proof === undefined) return { rule, status: "not_applicable", why: `Checked for each deploy: the commit must have run below production for ${f.soakMinutes} minutes first.`, fix: null };
  if (f.proof === null) return { rule, status: "unknown", why: "V19 couldn't read where this commit has run.", fix: "Try again in a minute. The guard holds deploys until it can check." };
  if (!f.proof.length) return { rule, status: "broken", why: "This commit hasn't been deployed successfully to any environment below production.", fix: `Deploy it to staging (or another lower environment) first and let it run for ${f.soakMinutes} minutes.` };
  const failing = f.proof.filter((p) => p.watchVerdict === "failing");
  const soaked = f.proof.filter((p) => p.watchVerdict !== "failing" && f.now.getTime() - p.completedAt.getTime() >= f.soakMinutes * 60_000);
  if (soaked.length) {
    const best = soaked.sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime())[0]!;
    return { rule, status: "met", why: `Ran in ${best.environment} for ${minutes(f.now.getTime() - best.completedAt.getTime())} minutes${best.watchVerdict === "healthy" ? " and Watch there says healthy" : ""}.`, fix: null };
  }
  if (failing.length && failing.length === f.proof.length) return { rule, status: "broken", why: `Watch is failing this commit in ${list(failing.map((p) => p.environment))}.`, fix: "Fix it below production first. The guard won't promote a release that is failing there." };
  const newest = f.proof.filter((p) => p.watchVerdict !== "failing").sort((a, b) => a.completedAt.getTime() - b.completedAt.getTime())[0]!;
  const left = Math.max(1, f.soakMinutes - minutes(f.now.getTime() - newest.completedAt.getTime()));
  return { rule, status: "broken", why: `Ran in ${newest.environment} for ${minutes(f.now.getTime() - newest.completedAt.getTime())} of the ${f.soakMinutes} minutes it needs.`, fix: `Wait about ${left} more minute${left === 1 ? "" : "s"}.` };
}

function fireRule(f: GuardFacts): RuleState {
  const rule = "no_fire" as const;
  if (f.watch === null || f.burn === null || f.incidents === null) return { rule, status: "unknown", why: "V19 couldn't read this environment's health (Watch, error budget or incidents).", fix: "Try again in a minute. The guard holds deploys until it can check." };
  const fires: string[] = [];
  const failing = f.watch.filter((w) => w.verdict === "failing");
  if (failing.length) fires.push(`Watch says ${list(failing.map((w) => w.service))} ${failing.length === 1 ? "is" : "are"} failing`);
  if (f.burn !== "none") {
    if (f.burn.fast.length) fires.push(`${list(f.burn.fast)} ${f.burn.fast.length === 1 ? "is" : "are"} burning the error budget 14.4x too fast`);
    if (f.burn.slow.length) fires.push(`${list(f.burn.slow)} ${f.burn.slow.length === 1 ? "has" : "have"} burned the error budget 6x too fast for six hours`);
  }
  if (f.incidents.length) fires.push(`${f.incidents.length} serious incident${f.incidents.length === 1 ? " is" : "s are"} open (${f.incidents.slice(0, 2).map((i) => i.title).join("; ")})`);
  if (fires.length) return { rule, status: "broken", why: `${fires.join(". ")}.`, fix: "Roll back, or deploy a fix with a written reason (fix forward). Anything else waits until production is healthy." };
  return { rule, status: "met", why: "Production is healthy: nothing failing, no fast burn, no open serious incident.", fix: null };
}

function onCallRule(f: GuardFacts): RuleState {
  const rule = "someone_on_call" as const;
  if (f.staffedRotations === null) return { rule, status: "unknown", why: "V19 couldn't read on-call rotations.", fix: "Try again in a minute. The guard holds deploys until it can check." };
  if (f.staffedRotations === 0) return { rule, status: "broken", why: "No on-call rotation has anyone on it, so an alert would reach no one.", fix: "Set up a rotation in On-call (Tickets → On-call in the desktop app, or Delivery → On-call here)." };
  const staffed = `${f.staffedRotations} on-call rotation${f.staffedRotations === 1 ? "" : "s"} with people on ${f.staffedRotations === 1 ? "it" : "them"}`;
  if (f.coverageGaps === undefined) return { rule, status: "met", why: `${staffed}.`, fix: null };
  if (f.coverageGaps === null) return { rule, status: "unknown", why: "V19 couldn't work out who would be paged over the next day.", fix: "Try again in a minute. The guard holds deploys until it can check." };
  const gap = coverageHoldGap(f.coverageGaps, f.now);
  if (!gap) return { rule, status: "met", why: `${staffed}, and a critical or high page would reach someone for the next ${COVERAGE_HOLD_HOURS} hours.`, fix: null };
  if (gap.kind === "no_policy") return { rule, status: "broken", why: "No escalation policy pages critical or high incidents, so an alert would reach no one.", fix: "Add an escalation policy for critical and high incidents in On-call." };
  const startsIn = Math.max(1, Math.round((gap.from.getTime() - f.now.getTime()) / 3_600_000));
  const when = gap.from.getTime() <= f.now.getTime() ? "right now" : `in ${startsIn} hour${startsIn === 1 ? "" : "s"}`;
  return { rule, status: "broken", why: `A critical or high page would reach nobody ${when}, for ${hoursSpan(gap)}.`, fix: "Cover that stretch in On-call (a cover shift or another person on the rotation), then deploy." };
}

/**
 * The first forecast gap that matters to a deploy now: one already running or starting within COVERAGE_HOLD_HOURS.
 * `late` stretches never count (someone is still reached), and gaps further out are left to On-call.
 */
export function coverageHoldGap<G extends { kind: string; from: Date; until: Date }>(gaps: readonly G[], now: Date): G | null {
  const horizon = now.getTime() + COVERAGE_HOLD_HOURS * 3_600_000;
  return [...gaps]
    .filter((g) => (g.kind === "nobody" || g.kind === "no_policy") && g.until.getTime() > now.getTime() && g.from.getTime() < horizon)
    .sort((a, b) => a.from.getTime() - b.from.getTime())[0] ?? null;
}

function hoursSpan(g: { from: Date; until: Date }): string {
  const h = Math.max(1, Math.round((g.until.getTime() - g.from.getTime()) / 3_600_000));
  return `about ${h} hour${h === 1 ? "" : "s"}`;
}

export interface GuardReport { rules: RuleState[]; verdict: "clear" | "blocked" | "unknown" }

export function evaluateGuard(f: GuardFacts): GuardReport {
  const rules = [watchedRule(f), provenRule(f), fireRule(f), onCallRule(f)];
  const verdict = rules.some((r) => r.status === "broken") ? "blocked" : rules.some((r) => r.status === "unknown") ? "unknown" : "clear";
  return { rules, verdict };
}

/** The rules a change would add to what deploys face now: all four when switching on, only On-call for the hold. */
function previewRules(report: GuardReport, change: GuardPreviewChange): RuleState[] {
  return change === "coverage_hold" ? report.rules.filter((r) => r.rule === "someone_on_call") : report.rules;
}

/** What the change would do to deploys now: held, waiting for V19 to check, or free to go. */
export function guardPreviewVerdict(report: GuardReport, change: GuardPreviewChange): GuardReport["verdict"] {
  const rules = previewRules(report, change);
  return rules.some((r) => r.status === "broken") ? "blocked" : rules.some((r) => r.status === "unknown") ? "unknown" : "clear";
}

/** A change an admin is about to make, previewed against the environment as it is now. */
export type GuardPreviewChange = "switch_on" | "coverage_hold";

/**
 * One plain sentence on what a change would do to deploys right now, from the environment-wide report as if the change
 * were already made. A forecast of the current facts, never a promise: each deploy is still checked when it starts.
 * Only rules that would break or be unknown are named, so the admin sees what to fix before switching on.
 */
export function guardPreviewLine(report: GuardReport, change: GuardPreviewChange): string {
  const rules = previewRules(report, change);
  const broken = rules.filter((r) => r.status === "broken");
  const unknown = rules.filter((r) => r.status === "unknown");
  const lead = change === "switch_on" ? "If you switch the guard on now" : "If deploys wait for On-call gaps now";
  if (broken.length) return `${lead}, deploys here would be held. ${broken.map((r) => `${GUARD_RULE_TEXT[r.rule].title}: ${r.why}`).join(" ")}`;
  if (unknown.length) return `${lead}, deploys here would wait until V19 can check: ${unknown.map((r) => GUARD_RULE_TEXT[r.rule].title.toLowerCase()).join(" and ")}.`;
  if (change === "coverage_hold") return `${lead}, deploys here could still go out: a critical or high page would reach someone for the next ${COVERAGE_HOLD_HOURS} hours.`;
  return `${lead}, deploys here could go out. Each deploy is still checked when it starts, including that its commit ran below production first.`;
}

// ---------- the deploy decision ----------

export type GuardRefusal = "guard_unavailable" | "guard_rules_broken" | "guard_fix_reason_required";
export type GuardDecision =
  | { ok: true; fixForward: boolean }
  | { ok: false; error: GuardRefusal; message: string; rules: Array<{ rule: GuardRule; why: string; fix: string | null }> };

/**
 * May this deploy go out? Unknown blocks. When the only broken rule is "no fire", a fix-forward reason of at least
 * FIX_REASON_MIN_LENGTH characters lets it through; every other rule still has to hold.
 */
export function guardDecision(report: GuardReport, fixReason: string): GuardDecision {
  const bad = report.rules.filter((r) => r.status === "broken" || r.status === "unknown");
  if (!bad.length) return { ok: true, fixForward: false };
  const rules = bad.map((r) => ({ rule: r.rule, why: r.why, fix: r.fix }));
  if (bad.some((r) => r.status === "unknown")) return { ok: false, error: "guard_unavailable", message: `The production guard couldn't check everything: ${bad.filter((r) => r.status === "unknown").map((r) => r.why).join(" ")}`, rules };
  if (bad.length === 1 && bad[0]!.rule === "no_fire") {
    if (fixReason.trim().length >= FIX_REASON_MIN_LENGTH) return { ok: true, fixForward: true };
    return { ok: false, error: "guard_fix_reason_required", message: `${bad[0]!.why} To fix forward, say what this deploy fixes (at least ${FIX_REASON_MIN_LENGTH} characters); it is recorded in the audit log.`, rules };
  }
  return { ok: false, error: "guard_rules_broken", message: `The production guard holds this deploy: ${bad.map((r) => `${GUARD_RULE_TEXT[r.rule].title}: ${r.why}`).join(" ")}`, rules };
}

/** The deploy gate's answer when the report itself could not be built (null): hold the deploy. */
export function guardGateDecision(report: GuardReport | null, fixReason: string): GuardDecision {
  if (!report) return { ok: false, error: "guard_unavailable", message: "The production guard couldn't check this environment. Try again in a minute.", rules: [] };
  return guardDecision(report, fixReason);
}

// ---------- agents and other CI/CD tools (Agent gateway) ----------

/**
 * Why an approved Agent gateway request may not go ahead on a guarded production environment. "holds" waits (the
 * fire goes out, or V19 can read the facts again); "refuses" needs someone to set something up (Watch, on-call),
 * so a waiting deployment in another tool is told no at once instead of waiting until its token runs out.
 */
export type GatewayGuardReason = "production_guard_holds" | "production_guard_refuses";
export type GatewayGuardStep =
  | { proceed: true; fixForward: boolean }
  | { proceed: false; reason: GatewayGuardReason; message: string; rules: Array<{ rule: GuardRule; why: string; fix: string | null }> };

/**
 * The guard for a deploy that runs outside V19 (an AI agent, Azure DevOps, GitLab, Harness, Octopus). V19 does not
 * see the commit or where it ran, so "proven below production" is not checked here; the other three rules are.
 * A fix forward is the approver's own note: at least FIX_REASON_MIN_LENGTH characters saying what it fixes.
 */
export function gatewayGuardStep(report: GuardReport | null, decisionNote: string | null | undefined): GatewayGuardStep {
  const d = guardGateDecision(report, decisionNote ?? "");
  if (d.ok) return { proceed: true, fixForward: d.fixForward };
  if (d.error === "guard_unavailable") return { proceed: false, reason: "production_guard_holds", message: `${d.message} The deploy waits until V19 can check.`, rules: d.rules };
  if (d.error === "guard_fix_reason_required") {
    const why = d.rules[0]?.why ?? "Production is unhealthy.";
    return { proceed: false, reason: "production_guard_holds", message: `${why} The deploy waits until production is healthy again. A fix can go out now when the person approving it says what it fixes in the approval note (at least ${FIX_REASON_MIN_LENGTH} characters).`, rules: d.rules };
  }
  return { proceed: false, reason: "production_guard_refuses", message: d.message, rules: d.rules };
}

// ---------- release evidence (round 6) ----------

/** What the deploy gate keeps with a commit, so the release evidence pack can show what the guard saw. */
export interface GuardEvidence { commitSha: string; soakMinutes: number; rules: Array<{ rule: GuardRule; status: RuleStatus; why: string }> }

/** The rules as the guard saw them for this deploy. No rules when the report couldn't be built at all. */
export function guardEvidence(report: GuardReport | null, soakMinutes: number, commitSha: string): GuardEvidence {
  return { commitSha: commitSha.toLowerCase(), soakMinutes, rules: report ? report.rules.map((r) => ({ rule: r.rule, status: r.status, why: r.why })) : [] };
}

/** The audit line for a deploy the guard let through. */
export function guardCheckedSummary(environment: string, repositoryFullName: string, commitSha: string, fixForward: boolean): string {
  return fixForward
    ? `Production guard let ${repositoryFullName}@${commitSha.slice(0, 12)} into ${environment} as a stated fix while production was unhealthy`
    : `Production guard checked ${repositoryFullName}@${commitSha.slice(0, 12)} for ${environment}: all four rules held`;
}
