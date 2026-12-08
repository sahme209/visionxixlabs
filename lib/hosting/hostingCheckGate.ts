/**
 * Wait for checks before a Git auto-deploy, like Vercel's Deployment Checks: a pushed commit is deployed only once
 * every GitHub check on it has passed. Pure: the store reads GitHub and acts on the verdict.
 *
 * Honesty rules: a failed check means "not deployed" and names the check; V19's own statuses never count (they
 * would wait on themselves); a commit with no checks at all deploys after a short grace period and says so, never
 * as "checks passed"; still waiting after the limit gives up instead of deploying unchecked code.
 */

export const CHECK_WAIT_LIMIT_MS = 2 * 60 * 60_000;
/** Checks usually register within seconds of a push; after this long with none, the commit has none. */
export const NO_CHECKS_GRACE_MS = 3 * 60_000;

export type CheckItem = { name: string; state: "passed" | "failed" | "running" };

export type GateVerdict =
  | { kind: "deploy"; note: string; checked: number }
  | { kind: "hold"; note: string; failed: string[] }
  | { kind: "wait"; note: string; done: number; total: number }
  | { kind: "give_up"; note: string };

const PASSED = new Set(["success", "neutral", "skipped"]);

/** V19's own statuses (merge check, tests it ran, hosting deploy status) are results of V19, not checks on the code. */
export function isOwnCheck(name: string): boolean {
  return /^v19\//i.test(name) || /^V19 Hosting \//.test(name);
}

/** Check runs and commit statuses as one list, without V19's own, newest result per name. */
export function checkItems(digest: {
  checks: Array<{ name: string; status: string; conclusion: string | null }>;
  statuses: Array<{ context: string; state: string }>;
}): CheckItem[] {
  const byName = new Map<string, CheckItem>();
  const put = (item: CheckItem) => {
    const prior = byName.get(item.name);
    // When a name appears more than once (matrix jobs, reruns), a failure or a run still going wins.
    if (!prior || rank(item.state) > rank(prior.state)) byName.set(item.name, item);
  };
  for (const c of digest.checks) {
    if (isOwnCheck(c.name)) continue;
    put({ name: c.name, state: c.status !== "completed" ? "running" : PASSED.has(c.conclusion ?? "") ? "passed" : "failed" });
  }
  for (const s of digest.statuses) {
    if (isOwnCheck(s.context)) continue;
    put({ name: s.context, state: s.state === "success" ? "passed" : s.state === "pending" ? "running" : "failed" });
  }
  return [...byName.values()];
}

function rank(state: CheckItem["state"]): number {
  return state === "failed" ? 2 : state === "running" ? 1 : 0;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

function list(names: string[]): string {
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  return shown.join(", ") + (more > 0 ? ` and ${more} more` : "");
}

export function checkGateVerdict(items: CheckItem[], commitSha: string, waitedMs: number): GateVerdict {
  const c = shortSha(commitSha);
  const failed = items.filter((i) => i.state === "failed").map((i) => i.name);
  if (failed.length) {
    return { kind: "hold", failed, note: `Not deployed: ${list(failed)} failed on ${c}` };
  }
  const done = items.filter((i) => i.state === "passed").length;
  if (items.length === 0) {
    if (waitedMs >= NO_CHECKS_GRACE_MS) return { kind: "deploy", checked: 0, note: `GitHub reported no checks for ${c}` };
    return { kind: "wait", done: 0, total: 0, note: `Waiting for checks to start on ${c}` };
  }
  if (done === items.length) {
    return { kind: "deploy", checked: done, note: done === 1 ? `The one check passed on ${c}` : `All ${done} checks passed on ${c}` };
  }
  if (waitedMs >= CHECK_WAIT_LIMIT_MS) {
    const running = items.filter((i) => i.state === "running").map((i) => i.name);
    return { kind: "give_up", note: `Not deployed: ${list(running)} still running on ${c} after 2 hours` };
  }
  return { kind: "wait", done, total: items.length, note: `Waiting for checks on ${c}: ${done} of ${items.length} done` };
}
