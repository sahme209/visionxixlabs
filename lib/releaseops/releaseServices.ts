/**
 * The release record across V19's own services (pure). For one repository commit, the release evidence pack
 * already holds what the deploy pipeline recorded; this adds what V19's other services recorded about the same
 * release, so one record answers "what happened to this release" instead of one page per service:
 *
 * - V19 Runner: the test job for this commit (latest attempt, earlier attempts, flaky or not).
 * - V19 Secrets: the secrets each deployment of this commit read, by name and version (never a value).
 * - V19 Flags: flags flipped in an environment while this commit was what it ran (from the deploy until the next
 *   deploy there, at most 24 hours, so a flip a week later is not blamed on this release).
 * - V19 Watch: the health checks Watch ran against each deployment of this commit.
 * - V19 On-call: incidents opened on these deployments, and whether someone was paged.
 *
 * Every service gets one line even when it recorded nothing, and the line says why: V19 saw nothing, the
 * service is not set up here (the work may happen in an outside tool V19 can't see), or V19 could not tell.
 * Nothing here is ever invented and an outside tool is never described as missing or wrong.
 */

export type ServiceKey = "runner" | "secrets" | "flags" | "watch" | "on_call";
/** recorded = V19 has records for this release; none = set up but nothing for this release; not_set_up = not used in this workspace or repository; unknown = V19 could not tell. */
export type ServiceState = "recorded" | "none" | "not_set_up" | "unknown";

export interface PackRunnerTest {
  jobId: string; status: string; attempt: number; earlierAttempts: number; earlierFailed: number;
  flaky: boolean; finishedAt: string | null; durationMs: number | null; reason: string | null;
}
export interface PackSecretRead { executionId: string; environment: string; name: string; version: number; readBy: string; at: string }
export interface PackFlagFlip {
  id: string; flag: string; environment: string; turnsOn: boolean; status: string; requestedBy: string;
  startedAt: string | null; completedAt: string | null; reason: string;
  /** The deployment of this commit that was live in that environment when the flip started. */
  duringDeployment: string;
}
export interface PackWatchRecord { executionId: string; service: string; environment: string; checks: number; failed: number; firstAt: string; lastAt: string }
export interface PackIncident {
  id: string; executionId: string; environment: string; source: "production_guard" | "failed_deployment" | "reported";
  severity: string; status: string; title: string; openedAt: string; paged: boolean; acknowledgedAt: string | null;
}
export interface ServiceLine { service: ServiceKey; name: string; state: ServiceState; line: string }

export interface ReleaseServices {
  lines: ServiceLine[];
  runnerTests: PackRunnerTest[]; secretsRead: PackSecretRead[]; flagFlips: PackFlagFlip[]; watch: PackWatchRecord[]; incidents: PackIncident[];
}

/** Whether each service is in use here. undefined = could not be read. */
export interface ServicesSetUp { runner?: boolean; secrets?: boolean; flags?: boolean; watch?: boolean; onCall?: boolean }

export interface ReleaseServicesInput {
  runnerTests?: PackRunnerTest[]; secretsRead?: PackSecretRead[]; flagFlips?: PackFlagFlip[]; watch?: PackWatchRecord[]; incidents?: PackIncident[];
  /** Sections whose read failed: their line says V19 could not tell rather than "nothing". */
  unreadable?: ServiceKey[];
  setUp?: ServicesSetUp;
  /** How many deployments of this commit the pack holds; with none, the per-deployment services have nothing to attach to. */
  deployments: number;
}

export const SERVICE_NAMES: Record<ServiceKey, string> = { runner: "V19 Runner", secrets: "V19 Secrets", flags: "V19 Flags", watch: "V19 Watch", on_call: "V19 On-call" };
const SERVICE_ORDER: ServiceKey[] = ["runner", "secrets", "flags", "watch", "on_call"];

/** Where each service is set up, for the "Set up" link under a line that says it isn't. */
export const SERVICE_SETUP_HREF: Record<ServiceKey, string> = {
  runner: "/control/runners", secrets: "/control/secrets", flags: "/control/flags", watch: "/control/watch", on_call: "/control/on-call",
};

const by = <T>(key: (x: T) => string) => (a: T, b: T) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const SETUP_KEY: Record<ServiceKey, keyof ServicesSetUp> = { runner: "runner", secrets: "secrets", flags: "flags", watch: "watch", on_call: "onCall" };

/** The flaky label used everywhere: a pass only counts as flaky when an earlier attempt on the very same commit failed. */
export function runnerTestLine(t: PackRunnerTest): string {
  const tries = t.attempt > 1 ? ` on attempt ${t.attempt}` : "";
  if (t.status === "succeeded") return t.flaky
    ? `Tests passed${tries} after ${plural(t.earlierFailed, "earlier attempt")} failed on this same commit (flaky, not a clean pass).`
    : `Tests passed${tries}${t.durationMs !== null ? ` in ${Math.max(1, Math.round(t.durationMs / 1000))} s` : ""}.`;
  if (t.status === "failed" || t.status === "timed_out") return `Tests ${t.status === "timed_out" ? "timed out" : "failed"}${tries}${t.reason ? `: ${t.reason.slice(0, 160)}` : "."}`;
  if (t.status === "cancelled" || t.status === "superseded") return `The test run${tries} was ${t.status === "superseded" ? "replaced by a newer commit's run" : "cancelled"} before it finished.`;
  return `Tests are ${t.status === "running" ? "running" : "waiting for a server"}${tries}.`;
}

function lineFor(service: ServiceKey, input: ReleaseServicesInput, s: Omit<ReleaseServices, "lines">): ServiceLine {
  const name = SERVICE_NAMES[service];
  const setUp = input.setUp?.[SETUP_KEY[service]];
  const unreadable = (input.unreadable ?? []).includes(service);
  const make = (state: ServiceState, line: string): ServiceLine => ({ service, name, state, line });
  const unknown = make("unknown", `V19 could not read ${name} for this release just now, so this record doesn't say either way.`);
  if (unreadable) return unknown;
  const notSetUp = (what: string) => make("not_set_up", `${name} isn't set up ${what}, so ${service === "runner" ? "any tests ran outside V19 and only what CI reported is here" : "V19 has nothing of its own to add here"}.`);
  switch (service) {
    case "runner": {
      const latest = s.runnerTests[s.runnerTests.length - 1];
      if (latest) return make("recorded", runnerTestLine(latest));
      if (setUp === false) return notSetUp("for this repository");
      if (setUp === undefined) return unknown;
      return make("none", "V19 Runner tests this repository but has no test run for this commit.");
    }
    case "secrets": {
      if (s.secretsRead.length) {
        const names = [...new Set(s.secretsRead.map((r) => `${r.name} v${r.version}`))];
        return make("recorded", `The deployments read ${plural(names.length, "secret version")} from V19 Secrets: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}. Names and versions only, never values.`);
      }
      if (setUp === false) return notSetUp("in this workspace");
      if (setUp === undefined) return unknown;
      return make("none", input.deployments ? "No deployment of this commit read a V19 secret." : "No deployment of this commit is recorded, so no secret read can be tied to it.");
    }
    case "flags": {
      if (s.flagFlips.length) {
        const keys = [...new Set(s.flagFlips.map((f) => f.flag))];
        return make("recorded", `${plural(s.flagFlips.length, "flag flip")} happened while this commit was live: ${keys.slice(0, 6).join(", ")}${keys.length > 6 ? ` and ${keys.length - 6} more` : ""}. A problem after the deploy may come from a flip, not the code.`);
      }
      if (setUp === false) return notSetUp("in this workspace");
      if (setUp === undefined) return unknown;
      return make("none", "No V19 flag was flipped in these environments while this commit was live.");
    }
    case "watch": {
      if (s.watch.length) {
        const checks = s.watch.reduce((n, w) => n + w.checks, 0); const failed = s.watch.reduce((n, w) => n + w.failed, 0);
        return make("recorded", `V19 Watch ran ${plural(checks, "health check")} against these deployments${failed ? `; ${failed} failed` : ", all passed"}.`);
      }
      if (setUp === false) return notSetUp("for this repository");
      if (setUp === undefined) return unknown;
      return make("none", input.deployments ? "V19 Watch watches this repository but recorded no check against these deployments." : "No deployment of this commit is recorded, so no Watch check can be tied to it.");
    }
    case "on_call": {
      if (s.incidents.length) {
        const paged = s.incidents.filter((i) => i.paged).length;
        return make("recorded", `${plural(s.incidents.length, "incident")} opened on these deployments${paged ? `, ${paged} paged someone on call` : ", none paged anyone"}.`);
      }
      if (setUp === false) return make("not_set_up", "V19 On-call has no rotation here, so V19 pages nobody; incidents may be handled in an outside tool V19 can't see.");
      if (setUp === undefined) return unknown;
      return make("none", "No incident was opened on these deployments.");
    }
  }
}

/** Sorted, deterministic sections and one line per service. */
export function buildReleaseServices(input: ReleaseServicesInput): ReleaseServices {
  const s = {
    runnerTests: [...(input.runnerTests ?? [])].sort(by((t) => `${t.finishedAt ?? "~"}\u0000${t.jobId}`)),
    secretsRead: [...(input.secretsRead ?? [])].sort(by((r) => `${r.at}\u0000${r.executionId}\u0000${r.name}`)),
    flagFlips: [...(input.flagFlips ?? [])].sort(by((f) => `${f.startedAt ?? ""}\u0000${f.id}`)),
    watch: [...(input.watch ?? [])].sort(by((w) => `${w.firstAt}\u0000${w.executionId}\u0000${w.service}`)),
    incidents: [...(input.incidents ?? [])].sort(by((i) => `${i.openedAt}\u0000${i.id}`)),
  };
  return { lines: SERVICE_ORDER.map((k) => lineFor(k, input, s)), ...s };
}

/**
 * Gaps the services add to the pack: facts an auditor should see, not "you don't use our product". A deploy of a
 * commit whose latest V19 Runner run did not pass, or a release health check failure, is evidence; a service that
 * isn't set up is not a gap (the line already says so).
 */
export function releaseServiceGaps(services: ReleaseServices, deployed: boolean): string[] {
  const gaps: string[] = [];
  const latest = services.runnerTests[services.runnerTests.length - 1];
  if (deployed && latest && (latest.status === "failed" || latest.status === "timed_out")) gaps.push(`This commit was deployed although its latest V19 Runner test run ${latest.status === "timed_out" ? "timed out" : "failed"}.`);
  if (deployed && latest && latest.flaky) gaps.push("This commit's V19 Runner tests passed only after failing on the same commit (flaky), so the pass is not a clean one.");
  const unread = services.lines.filter((l) => l.state === "unknown").map((l) => l.name);
  if (unread.length) gaps.push(`V19 could not read ${unread.join(", ")} for this release, so the record says nothing either way about ${unread.length === 1 ? "it" : "them"}.`);
  return gaps;
}

/**
 * Flips that started while one of these deployments was the live one in its environment: from its finish until the
 * next deployment there (any commit), at most 24 hours. `deploys` is every deployment in those environments in the
 * window, so "next" can be another commit; `ours` are this commit's deployment ids.
 */
export const FLIP_WINDOW_MS = 24 * 60 * 60 * 1000;
export function flipsDuringRelease<F extends { environmentId: string; startedAt: Date | null; createdAt: Date }>(
  flips: readonly F[], deploys: ReadonlyArray<{ id: string; environmentId: string; completedAt: Date | null; createdAt: Date }>, ours: ReadonlySet<string>,
): Array<F & { duringDeployment: string }> {
  const byEnv = new Map<string, Array<{ id: string; at: number }>>();
  for (const d of deploys) {
    const at = (d.completedAt ?? d.createdAt).getTime();
    byEnv.set(d.environmentId, [...(byEnv.get(d.environmentId) ?? []), { id: d.id, at }].sort((a, b) => a.at - b.at));
  }
  const out: Array<F & { duringDeployment: string }> = [];
  for (const f of flips) {
    const at = (f.startedAt ?? f.createdAt).getTime();
    const list = byEnv.get(f.environmentId) ?? [];
    let live: { id: string; at: number } | null = null; let next: number | null = null;
    for (const d of list) { if (d.at <= at) live = d; else { next = d.at; break; } }
    if (!live || !ours.has(live.id)) continue;
    if (at - live.at > FLIP_WINDOW_MS || (next !== null && at >= next)) continue;
    out.push({ ...f, duringDeployment: live.id });
  }
  return out;
}

/** Which incident source an id came from; matches the On-call noise report's prefixes. */
export function incidentSourceOf(id: string): PackIncident["source"] {
  return id.startsWith("grdinc_") ? "production_guard" : id.startsWith("depinc_") ? "failed_deployment" : "reported";
}
