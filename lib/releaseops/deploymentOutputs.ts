/**
 * Deployment outputs (pure). A deploy workflow reports named values it produced (a database endpoint, a
 * build number, a Terraform output, a canary URL) to its V19 deployment. The next stage, a deployment that
 * promotes from this one, reads them, so values flow from dev to staging to production without being
 * copied by hand. Outputs are plain configuration: a value that looks like a credential is refused.
 */

export const MAX_OUTPUTS = 50;
export const MAX_OUTPUT_VALUE = 4096;
/** A workflow may still report outputs this long after V19 saw its run complete. */
export const OUTPUT_GRACE_MS = 15 * 60_000;

const KEY = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

/** Recognisable credential shapes. Outputs are readable by every key that can read deployments. */
const SECRET_SHAPES: ReadonlyArray<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key"],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, "GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}\b/, "GitHub token"],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/, "Slack token"],
  [/\bsk_live_[A-Za-z0-9]{16,}\b/, "Stripe key"],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JSON web token"],
  [/:\/\/[^\s:/@]+:[^\s@/]+@/, "URL with a password"],
];

/** The kind of credential a value looks like, or null. Shared with deployment notes. */
export function credentialShape(value: string): string | null {
  return SECRET_SHAPES.find(([re]) => re.test(value))?.[1] ?? null;
}

export type OutputsResult =
  | { ok: true; outputs: Record<string, string> }
  | { ok: false; error: "outputs_invalid"; detail: string };

export function validateOutputs(input: unknown): OutputsResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: "outputs_invalid", detail: "outputs is an object of name → string value" };
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length === 0) return { ok: false, error: "outputs_invalid", detail: "send at least one output" };
  if (entries.length > MAX_OUTPUTS) return { ok: false, error: "outputs_invalid", detail: `at most ${MAX_OUTPUTS} outputs` };
  const outputs: Record<string, string> = {};
  for (const [key, value] of entries) {
    if (!KEY.test(key)) return { ok: false, error: "outputs_invalid", detail: `${key.slice(0, 64)}: names are letters, digits, _ . - and start with a letter or _` };
    const v = typeof value === "number" || typeof value === "boolean" ? String(value) : value;
    if (typeof v !== "string") return { ok: false, error: "outputs_invalid", detail: `${key}: values are strings, numbers or booleans` };
    if (v.length > MAX_OUTPUT_VALUE) return { ok: false, error: "outputs_invalid", detail: `${key}: at most ${MAX_OUTPUT_VALUE} characters` };
    const secret = credentialShape(v);
    if (secret) return { ok: false, error: "outputs_invalid", detail: `${key} looks like a ${secret}. Outputs are not secret storage; keep credentials in your secret manager.` };
    outputs[key] = v;
  }
  return { ok: true, outputs };
}

/** Stored outputs as a plain string map (anything else stored is ignored). */
export function readOutputs(stored: unknown): Record<string, string> {
  if (typeof stored !== "object" || stored === null || Array.isArray(stored)) return {};
  return Object.fromEntries(Object.entries(stored as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string"));
}

/** Later reports overwrite earlier values of the same name; the total stays capped. */
export function mergeOutputs(existing: unknown, incoming: Record<string, string>): { ok: true; outputs: Record<string, string> } | { ok: false; error: "outputs_invalid"; detail: string } {
  const merged = { ...readOutputs(existing), ...incoming };
  if (Object.keys(merged).length > MAX_OUTPUTS) return { ok: false, error: "outputs_invalid", detail: `a deployment holds at most ${MAX_OUTPUTS} outputs` };
  return { ok: true, outputs: merged };
}

/** Whether a deployment still takes outputs: running, or completed within the grace period. */
export function acceptsOutputs(execution: { status: string; completedAt: Date | null }, now: Date): boolean {
  if (execution.status !== "completed") return execution.status !== "reserved";
  return !execution.completedAt || now.getTime() - execution.completedAt.getTime() <= OUTPUT_GRACE_MS;
}
