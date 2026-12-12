/**
 * V19 Watch deeper checks (pure, no imports from runtime code). On top of an HTTP check's status range and text:
 * request headers (stored sealed, never shown again), a response-time limit, text that must not appear, one JSON
 * value, and how many days the TLS certificate has left. The same rules judge every run, scheduled or by hand.
 */

export const MAX_HEADERS = 5;
export const MAX_LATENCY_MIN = 100;
export const MAX_LATENCY_MAX = 10_000;
export const CERT_DAYS_MIN = 1;
export const CERT_DAYS_MAX = 90;

/** Headers V19 sets itself or that would change how the connection works. */
const RESERVED = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization", "proxy-connection", "expect"]);
const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;
const JSON_PATH_RE = /^[A-Za-z0-9_$-]{1,64}(\.[A-Za-z0-9_$-]{1,64}){0,7}$/;

export interface CheckHeader { name: string; value: string }
export interface CheckRules {
  maxLatencyMs: number | null;
  mustNotContain: string | null;
  jsonPath: string | null;
  jsonExpect: string | null;
  certMinDays: number | null;
}
export const NO_RULES: CheckRules = { maxLatencyMs: null, mustNotContain: null, jsonPath: null, jsonExpect: null, certMinDays: null };

export type CheckRulesError = "headers_invalid" | "max_latency_invalid" | "must_not_contain_invalid" | "json_invalid" | "cert_days_invalid";

const blank = (v: unknown) => v === undefined || v === null || v === "";
const plainText = (v: unknown, max: number) => typeof v === "string" && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v);

/**
 * Validates the deeper rules. `headers` undefined keeps the saved headers; an empty list removes them.
 * A HEAD check reads no body, so text and JSON rules are refused on it.
 */
export function validateCheckRules(raw: Record<string, unknown>, method: string, timeoutMs: number):
  { ok: true; value: CheckRules; headers: CheckHeader[] | undefined } | { ok: false; error: CheckRulesError } {
  let headers: CheckHeader[] | undefined;
  if (raw.headers !== undefined) {
    if (!Array.isArray(raw.headers) || raw.headers.length > MAX_HEADERS) return { ok: false, error: "headers_invalid" };
    const seen = new Set<string>();
    headers = [];
    for (const h of raw.headers as unknown[]) {
      const name = typeof (h as CheckHeader)?.name === "string" ? (h as CheckHeader).name.trim() : "";
      const value = (h as CheckHeader)?.value;
      if (!HEADER_NAME_RE.test(name) || RESERVED.has(name.toLowerCase()) || seen.has(name.toLowerCase())) return { ok: false, error: "headers_invalid" };
      if (!plainText(value, 500) || !(value as string).trim()) return { ok: false, error: "headers_invalid" };
      seen.add(name.toLowerCase());
      headers.push({ name, value: (value as string).trim() });
    }
  }
  let maxLatencyMs: number | null = null;
  if (!blank(raw.maxLatencyMs)) {
    const n = Number(raw.maxLatencyMs);
    if (!Number.isInteger(n) || n < MAX_LATENCY_MIN || n > MAX_LATENCY_MAX || n >= timeoutMs) return { ok: false, error: "max_latency_invalid" };
    maxLatencyMs = n;
  }
  let mustNotContain: string | null = null;
  if (!blank(raw.mustNotContain)) {
    if (!plainText(raw.mustNotContain, 100) || method === "HEAD") return { ok: false, error: "must_not_contain_invalid" };
    mustNotContain = raw.mustNotContain as string;
  }
  let jsonPath: string | null = null, jsonExpect: string | null = null;
  if (!blank(raw.jsonPath) || !blank(raw.jsonExpect)) {
    if (method === "HEAD" || typeof raw.jsonPath !== "string" || !JSON_PATH_RE.test(raw.jsonPath.trim())) return { ok: false, error: "json_invalid" };
    if (!plainText(raw.jsonExpect ?? "", 100) || blank(raw.jsonExpect)) return { ok: false, error: "json_invalid" };
    jsonPath = raw.jsonPath.trim();
    jsonExpect = raw.jsonExpect as string;
  }
  let certMinDays: number | null = null;
  if (!blank(raw.certMinDays)) {
    const n = Number(raw.certMinDays);
    if (!Number.isInteger(n) || n < CERT_DAYS_MIN || n > CERT_DAYS_MAX) return { ok: false, error: "cert_days_invalid" };
    certMinDays = n;
  }
  return { ok: true, value: { maxLatencyMs, mustNotContain, jsonPath, jsonExpect, certMinDays }, headers };
}

/** Whether a run must read the body. */
export function needsBody(check: { mustContain: string | null }, rules: CheckRules): boolean {
  return Boolean(check.mustContain || rules.mustNotContain || rules.jsonPath);
}

/**
 * The value at a dotted path ("status", "checks.db.status", "items.0.id") as text: strings as they are, numbers,
 * booleans and null as JSON writes them. `not_json` when the body isn't JSON, `missing` when the path isn't there.
 */
export function jsonValueAt(body: string | null, path: string): { found: true; text: string } | { found: false; why: "not_json" | "missing" } {
  let node: unknown;
  try { node = JSON.parse(body ?? ""); } catch { return { found: false, why: "not_json" }; }
  for (const part of path.split(".")) {
    if (node === null || typeof node !== "object") return { found: false, why: "missing" };
    if (!Object.prototype.hasOwnProperty.call(node, part)) return { found: false, why: "missing" };
    node = (node as Record<string, unknown>)[part];
  }
  if (node !== null && typeof node === "object") return { found: true, text: JSON.stringify(node) };
  return { found: true, text: typeof node === "string" ? node : JSON.stringify(node) };
}

/** Whole days until a certificate expires (negative once expired), or null when not known. */
export function certDaysLeft(validTo: Date | null | undefined, now: Date): number | null {
  if (!validTo || Number.isNaN(validTo.getTime())) return null;
  return Math.floor((validTo.getTime() - now.getTime()) / 86_400_000);
}

export type RuleFailure = "too_slow" | "forbidden_text" | "json_mismatch" | "certificate_expiring";

/**
 * Judges the deeper rules on an answer that already passed the status range and text. A certificate that can't be
 * read never fails the run on its own (the connection itself was TLS-verified), and never counts as a pass of that rule
 * either: the board says "not known".
 */
export function judgeRules(rules: CheckRules, r: { latencyMs: number; body: string | null; certValidTo?: Date | null }, now: Date): RuleFailure | null {
  if (rules.certMinDays !== null) {
    const left = certDaysLeft(r.certValidTo, now);
    if (left !== null && left < rules.certMinDays) return "certificate_expiring";
  }
  if (rules.mustNotContain && (r.body ?? "").includes(rules.mustNotContain)) return "forbidden_text";
  if (rules.jsonPath && rules.jsonExpect !== null) {
    const v = jsonValueAt(r.body, rules.jsonPath);
    if (!v.found || v.text !== rules.jsonExpect) return "json_mismatch";
  }
  if (rules.maxLatencyMs !== null && r.latencyMs > rules.maxLatencyMs) return "too_slow";
  return null;
}

/** One line for the board: "Checks: answers within 800 ms, no "maintenance", status = ok, certificate 14+ days". */
export function rulesSummary(rules: CheckRules, headerNames: readonly string[]): string | null {
  const parts = [
    headerNames.length ? `sends ${headerNames.join(", ")}` : null,
    rules.maxLatencyMs !== null ? `answers within ${rules.maxLatencyMs} ms` : null,
    rules.mustNotContain ? `never contains "${rules.mustNotContain}"` : null,
    rules.jsonPath ? `${rules.jsonPath} is ${rules.jsonExpect}` : null,
    rules.certMinDays !== null ? `certificate has ${rules.certMinDays}+ days left` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}
