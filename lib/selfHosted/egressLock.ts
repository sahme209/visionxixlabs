/**
 * Egress lock for self-hosted and air-gapped V19 (pure decision + a thin fetch wrapper).
 *
 * With V19_EGRESS=locked, every outgoing fetch from the server is checked before it leaves:
 * loopback, in-cluster service names (*.svc, *.svc.cluster.local) and the hosts an operator lists in
 * V19_EGRESS_ALLOW (exact names or "*.suffix", comma-separated; no IP ranges) are allowed, anything
 * else is refused with `v19_egress_blocked`. This is the application's own promise that it calls
 * nothing outside; the hard boundary is still the network (the Helm chart's NetworkPolicy, the
 * compose air-gapped overlay). It covers `fetch` only: database connections and anything opened
 * with node's http/https modules directly are not seen here, which is why the network layer stays.
 */

export type EgressMode = "open" | "locked";

export interface EgressPolicy {
  readonly mode: EgressMode;
  /** Exact host names and "*.suffix" patterns an operator allowed. */
  readonly allow: readonly string[];
  /** Set when V19_EGRESS has a value we don't understand; such a policy locks (fail closed). */
  readonly invalid?: string;
}

export type EgressDecision = { allowed: true } | { allowed: false; host: string; reason: "not_allowed" | "bad_url" };

const ALWAYS = ["localhost", "*.localhost", "*.svc", "*.svc.cluster.local"];

export function readEgressPolicy(env: Readonly<Record<string, string | undefined>>): EgressPolicy {
  const raw = (env.V19_EGRESS ?? "").trim().toLowerCase();
  const allow = (env.V19_EGRESS_ALLOW ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(h));
  if (raw === "" || raw === "open") return { mode: "open", allow };
  if (raw === "locked") return { mode: "locked", allow };
  return { mode: "locked", allow, invalid: raw };
}

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1;
  return host === pattern;
}

function isLoopback(host: string): boolean {
  if (host === "::1" || host === "[::1]") return true;
  const m = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return !!m && m.slice(1).every((p) => Number(p) <= 255);
}

/** May the server call this address? */
export function egressDecision(url: string | URL, policy: EgressPolicy): EgressDecision {
  if (policy.mode === "open") return { allowed: true };
  let parsed: URL;
  try {
    parsed = typeof url === "string" ? new URL(url) : url;
  } catch {
    return { allowed: false, host: "", reason: "bad_url" };
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:") return { allowed: true };
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (isLoopback(host)) return { allowed: true };
  if ([...ALWAYS, ...policy.allow].some((p) => hostMatches(host, p))) return { allowed: true };
  return { allowed: false, host, reason: "not_allowed" };
}

export class EgressBlockedError extends Error {
  readonly code = "v19_egress_blocked";
  constructor(readonly host: string) {
    super(`v19_egress_blocked: outgoing call to ${host || "an unreadable address"} refused (V19_EGRESS=locked). Add the host to V19_EGRESS_ALLOW if it is inside your network.`);
    this.name = "EgressBlockedError";
  }
}

/** What the lock has refused since this server started (per process). */
export interface EgressReport {
  readonly mode: EgressMode;
  readonly allow: readonly string[];
  readonly invalid?: string;
  readonly blocked: ReadonlyArray<{ host: string; count: number; lastAt: string }>;
}

type LockState = { policy: EgressPolicy; blocked: Map<string, { count: number; lastAt: string }>; installed: boolean };
// Kept on globalThis: Next.js loads instrumentation and each route as separate module instances, and
// the health route must report the lock instrumentation installed.
const KEY = Symbol.for("v19.selfHosted.egressLock");
const holder = globalThis as unknown as Record<symbol, LockState | undefined>;
const state: LockState = (holder[KEY] ??= { policy: { mode: "open", allow: [] }, blocked: new Map(), installed: false });

export function egressReport(): EgressReport {
  return {
    mode: state.policy.mode,
    allow: state.policy.allow,
    ...(state.policy.invalid ? { invalid: state.policy.invalid } : {}),
    blocked: [...state.blocked.entries()].slice(0, 50).map(([host, v]) => ({ host, ...v })),
  };
}

function requestUrl(input: unknown): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input === "object" && "url" in input && typeof (input as { url: unknown }).url === "string") return (input as { url: string }).url;
  return "";
}

/**
 * Wrap globalThis.fetch once. A no-op when the policy is open. Returns the policy in force.
 * `target` is injectable for tests.
 */
export function installEgressLock(
  env: Readonly<Record<string, string | undefined>>,
  target: { fetch: typeof fetch } = globalThis,
  now: () => Date = () => new Date(),
): EgressPolicy {
  state.policy = readEgressPolicy(env);
  if (state.policy.mode === "open" || state.installed) return state.policy;
  const original = target.fetch.bind(target);
  target.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const decision = egressDecision(requestUrl(input), state.policy);
    if (!decision.allowed) {
      const prior = state.blocked.get(decision.host);
      if (!prior) console.warn(`[egress] refused an outgoing call to ${decision.host || "an unreadable address"} (V19_EGRESS=locked)`);
      if (prior || state.blocked.size < 200) state.blocked.set(decision.host, { count: (prior?.count ?? 0) + 1, lastAt: now().toISOString() });
      throw new EgressBlockedError(decision.host);
    }
    return original(input, init);
  }) as typeof fetch;
  state.installed = true;
  return state.policy;
}

/** Test helper: forget what was installed and refused. */
export function resetEgressLockForTests(): void {
  state.policy = { mode: "open", allow: [] };
  state.blocked.clear();
  state.installed = false;
}
