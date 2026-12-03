/**
 * Environment-scoped configuration variables (pure kernel, no I/O).
 *
 * A variable is either a workspace default or an override for one
 * environment. Values are plain configuration; anything that looks like a
 * credential is refused so secrets stay in scoped, encrypted credentials.
 */
import { parseSecretReference } from "./secretReferences";
import { createHash } from "node:crypto";

export const WORKSPACE_SCOPE = "workspace" as const;
export type VariableScope = typeof WORKSPACE_SCOPE | `env:${string}`;
import { MAX_VARIABLE_VALUE } from "./scopedVariableMessages";
export { MAX_VARIABLE_VALUE };
export const MAX_VARIABLES_PER_WORKSPACE = 10_000;

export interface StoredVariable { key: string; value: string; scopeKey: string; description?: string | null }
export interface ResolvedVariable { key: string; value: string; source: "workspace" | "set" | "environment"; /** Variable set slug when source is "set". */ set?: string }

import type { VariableInputError } from "./scopedVariableMessages";
export type { VariableInputError } from "./scopedVariableMessages";
export { VARIABLE_ERROR_TEXT } from "./scopedVariableMessages";

const KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
const SECRET_KEY_WORDS = new Set(["SECRET", "SECRETS", "TOKEN", "TOKENS", "PASSWORD", "PASSWD", "PASS", "PWD", "PW", "PASSPHRASE", "APIKEY", "CREDENTIAL", "CREDENTIALS", "PRIVATE", "AUTH", "HMAC", "SALT"]);
const SECRET_KEY_PAIRS = ["API_KEY", "ACCESS_KEY", "SIGNING_KEY", "ENCRYPTION_KEY"];
function looksLikeSecretKey(key: string): boolean {
  const words = key.split("_");
  // A name ending in _KEY (SENDGRID_KEY, HMAC_KEY) is a key; _API at the end (OCTO_API) is usually an API key too.
  return words.some((w) => SECRET_KEY_WORDS.has(w)) || SECRET_KEY_PAIRS.some((pair) => `_${key}_`.includes(`_${pair}_`)) || /_(KEY|API)$/.test(key);
}
const SECRET_VALUE_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bAKIA[0-9A-Z]{16}\b/,          // AWS access key id
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}\b/, // Stripe secret and restricted keys
  /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/, // SendGrid
  /\bAPI-[A-Z0-9]{20,}\b/,              // Octopus Deploy API key
  /^\s*[0-9a-fA-F]{40,}\s*$/,           // a long hex string on its own: a key or hash secret
  /^\s*[A-Za-z0-9+/_-]{40,}={0,2}\s*$/, // a long random-looking token on its own
  /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/,    // Slack
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, // JWT
  /:\/\/[^\s/:@]+:[^\s/@]+@/,             // credentials inside a URL
  // A password inside a connection string or key=value list: "Password=…", "Pwd=…", "secret: …".
  /(^|[\s;,&?{"'])(password|pass\s?word|passwd|pwd|pass|secret|client_secret|api_?key|access_?token|auth_?token|sharedaccesskey|accountkey)["']?\s*[=:]\s*(?!\s*($|[;,&}]))/i,
];

/** True when a value looks like a credential. Shared by save-time validation and read-time withholding. */
export function looksLikeSecretValue(value: string): boolean {
  // A secret reference (secret://provider/path) is the safe way to point at a secret.
  if (parseSecretReference(value)) return false;
  return SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value));
}

export function scopeKeyFor(environmentId: string | null): VariableScope {
  return environmentId ? `env:${environmentId}` : WORKSPACE_SCOPE;
}

export function validateVariable(input: { key: string; value: string; scopeKey: string; description?: string | null }): VariableInputError[] {
  const errors: VariableInputError[] = [];
  if (!KEY.test(input.key)) errors.push("key_invalid");
  // A secret-sounding name is fine when its value is a reference to a secret manager, not the secret.
  else if (looksLikeSecretKey(input.key) && !parseSecretReference(input.value)) errors.push("looks_like_secret_key");
  if (input.value.length > MAX_VARIABLE_VALUE) errors.push("value_too_long");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(input.value)) errors.push("value_has_control_characters");
  if (looksLikeSecretValue(input.value)) errors.push("looks_like_secret_value");
  if (input.scopeKey !== WORKSPACE_SCOPE && !/^env:[A-Za-z0-9_-]{1,64}$/.test(input.scopeKey) && !/^set:[a-z0-9][a-z0-9-]{0,47}$/.test(input.scopeKey)) errors.push("scope_invalid");
  if ((input.description ?? "").length > 500) errors.push("description_too_long");
  return errors;
}

/** Resolve the variables one environment sees: its overrides win over workspace defaults. */
export function resolveVariables(variables: readonly StoredVariable[], environmentId: string): ResolvedVariable[] {
  const scope = scopeKeyFor(environmentId);
  const out = new Map<string, ResolvedVariable>();
  for (const v of variables) if (v.scopeKey === WORKSPACE_SCOPE) out.set(v.key, { key: v.key, value: v.value, source: "workspace" });
  for (const v of variables) if (v.scopeKey === scope) out.set(v.key, { key: v.key, value: v.value, source: "environment" });
  return [...out.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** Stable digest of what an environment resolved to, for release evidence. */
export function resolvedDigest(resolved: readonly ResolvedVariable[]): string {
  const canonical = JSON.stringify(resolved.map((v) => [v.key, v.value]));
  return createHash("sha256").update(canonical).digest("hex");
}

export { compareResolved, type ResolvedComparison } from "./scopedVariableCompare";

/** Keys set for some environments but with no workspace default: environments without an override will not see them. */
export function partialKeys(variables: readonly StoredVariable[], environmentIds: readonly string[]): Array<{ key: string; missingIn: string[] }> {
  const defaults = new Set(variables.filter((v) => v.scopeKey === WORKSPACE_SCOPE).map((v) => v.key));
  const byKey = new Map<string, Set<string>>();
  for (const v of variables) if (v.scopeKey.startsWith("env:")) {
    const set = byKey.get(v.key) ?? new Set<string>(); set.add(v.scopeKey.slice(4)); byKey.set(v.key, set);
  }
  const gaps: Array<{ key: string; missingIn: string[] }> = [];
  for (const [key, set] of [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (defaults.has(key)) continue;
    const missingIn = environmentIds.filter((id) => !set.has(id));
    if (missingIn.length) gaps.push({ key, missingIn });
  }
  return gaps;
}
