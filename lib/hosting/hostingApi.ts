import { PREVIEW_SCOPE, scopeBranch } from "@/lib/hosting/hostingOps";

/**
 * V19 Hosting from the terminal (pure): the query rules for the read-only public API that `vxl host apps`, `ls`,
 * `inspect` and `logs` call. Pure; safe in the browser. IO: hostingApiStore.ts.
 *
 * Rules:
 * - Read-only, except one app variable at a time (`vxl host env add|rm`, its own `hosting:variables` scope, keys of
 *   owners and admins only; rules in hostingVariableEdit.ts), and promote/redeploy (`vxl host promote|redeploy`,
 *   `deploy:request` scope), which start an ordinary governed deploy with every gate (hostingPromote.ts). Nothing
 *   here rolls back or changes a server; rollbacks stay in the desktop app and cockpit.
 * - Never a secret's value, an email address or a server address beyond the app's own public URL. Plain variable
 *   values appear only on the env read (`vxl host env`), which is what they are for; secrets appear there by name.
 * - Following logs goes by the line's own number, not its time, so a minute that arrives late is never skipped.
 */

export const REF_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const RELEASES_DEFAULT = 20;
export const RELEASES_MAX = 50;
export const LOG_LINES_DEFAULT = 100;
export const LOG_LINES_MAX = 200;
/** How far back the first read of `vxl host logs` looks (lines are kept 3 days). */
export const LOG_FIRST_WINDOW_MS = 24 * 3600_000;

export type LogKind = "runtime" | "requests";
export interface LogQuery {
  kind: LogKind;
  /** Environment slug or id, "previews", or null for all. */
  environment: string | null;
  /** runtime: "error" (errors only) or "warn" (warnings and errors). */
  level: "error" | "warn" | null;
  /** requests: server errors, client errors or slow (1 s or more). */
  status: "5xx" | "4xx" | "slow" | null;
  /** Words that must all appear (runtime text, or request path). */
  find: string;
  /** Only lines after this line number (from the previous answer's `cursor`), oldest first. */
  after: bigint | null;
  lines: number;
}

export function parseLimit(raw: string | null, fallback: number, max: number): number {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? Math.min(n, max) : fallback;
}

export function parseRef(raw: string | null): string | null {
  return raw && REF_RE.test(raw) ? raw : null;
}

export function parseLogQuery(q: URLSearchParams): { ok: true; query: LogQuery } | { ok: false; error: "invalid_kind" | "invalid_environment" | "invalid_after" } {
  const kindRaw = q.get("kind") ?? "runtime";
  if (kindRaw !== "runtime" && kindRaw !== "requests") return { ok: false, error: "invalid_kind" };
  const envRaw = q.get("environment");
  if (envRaw !== null && envRaw !== "" && !REF_RE.test(envRaw)) return { ok: false, error: "invalid_environment" };
  const afterRaw = q.get("after");
  if (afterRaw !== null && afterRaw !== "" && !/^\d{1,19}$/.test(afterRaw)) return { ok: false, error: "invalid_after" };
  const level = q.get("level");
  const status = q.get("status");
  return {
    ok: true,
    query: {
      kind: kindRaw,
      environment: envRaw ? envRaw : null,
      level: kindRaw === "runtime" && (level === "error" || level === "warn") ? level : null,
      status: kindRaw === "requests" && (status === "5xx" || status === "4xx" || status === "slow") ? status : null,
      find: (q.get("find") ?? "").replace(/[^\x21-\x7E ]/g, "").trim().slice(0, 120),
      after: afterRaw ? BigInt(afterRaw) : null,
      lines: parseLimit(q.get("lines"), LOG_LINES_DEFAULT, LOG_LINES_MAX),
    },
  };
}

/** The words of `find`, at most 5, for "every word must appear". */
export function findWords(find: string): string[] {
  return find.split(/\s+/).filter(Boolean).slice(0, 5);
}

/** The line number to follow from: the highest seen, or the one asked after when nothing new came. */
export function nextCursor(ids: bigint[], after: bigint | null): string | null {
  let max = after;
  for (const id of ids) if (max === null || id > max) max = id;
  return max === null ? null : max.toString();
}

/** A person's name for a script's output: never an email address. */
export function personName(name: string | null | undefined): string | null {
  const n = (name ?? "").trim();
  return n && !n.includes("@") ? n.slice(0, 80) : null;
}

export type ReleaseState = "live" | "rolling_out" | "building" | "failed" | "replaced" | "removed" | "cancelled";

/** One word for where a release stands, from its rollout status and whether it serves its environment now. */
export function releaseState(r: { status: string; canaryState: string | null }, liveId: string | null, id: string): ReleaseState {
  if (r.status === "healthy" && r.canaryState === "running") return "rolling_out";
  if (r.status === "healthy" && id === liveId) return "live";
  if (r.status === "failed") return "failed";
  if (r.status === "removed") return "removed";
  if (r.status === "cancelled") return "cancelled";
  if (r.status === "pending" || r.status === "building" || r.status === "pulling" || r.status === "starting") return "building";
  return "replaced";
}

/** What `vxl host domains` and GET /api/v1/hosting/apps/{app}/domains say about one environment's custom domains. */
export interface DomainCount { total: number; ready: number; needsYou: number }

export function countDomains(steps: string[]): DomainCount {
  return {
    total: steps.length,
    ready: steps.filter((s) => s === "ready").length,
    needsYou: steps.filter((s) => s === "add_record" || s === "fix_record" || s === "remove_ipv6").length,
  };
}

/** One line for the whole app: "2 of 3 custom domains ready; 1 needs a DNS change." */
export function domainsSentence(c: DomainCount): string {
  if (c.total === 0) return "No custom domains yet. Add one in V19 → Hosting → the app → Settings → Domains.";
  const head = c.ready === c.total ? `${c.total === 1 ? "The custom domain is" : `All ${c.total} custom domains are`} ready.` : `${c.ready} of ${c.total} custom domain${c.total === 1 ? "" : "s"} ready.`;
  if (!c.needsYou) return head;
  return `${head} ${c.needsYou} need${c.needsYou === 1 ? "s" : ""} a DNS change at your provider.`;
}

/** A server's HTTPS error, cut to one readable line (it comes from the server's own certificate check). */
export function httpsErrorLine(error: string | null | undefined): string | null {
  const one = String(error ?? "").replace(/\s+/g, " ").trim();
  return one ? (one.length > 200 ? `${one.slice(0, 197)}...` : one) : null;
}

/**
 * App variables only previews get: the ones for all previews and, per branch, the ones only pull-request previews
 * from that branch get. Plain values (app variables are never secrets). A preview starts from the first
 * environment's values, so these are what it adds on top.
 */
export interface PreviewVariables { all: Record<string, string>; branches: Array<{ branch: string; variables: Record<string, string> }> }
export function previewVariablesOf(app: Record<string, Record<string, string>>): PreviewVariables {
  const branches: PreviewVariables["branches"] = [];
  for (const [scope, variables] of Object.entries(app)) {
    const branch = scopeBranch(scope);
    if (branch && Object.keys(variables).length) branches.push({ branch, variables });
  }
  branches.sort((a, b) => a.branch.localeCompare(b.branch));
  return { all: app[PREVIEW_SCOPE] ?? {}, branches };
}
