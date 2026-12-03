/**
 * The built-in secrets store. Owners and admins save a secret value in V19, for every environment or
 * one; a configuration variable points at it as `secret://v19/<name>`. Values are encrypted at rest,
 * bound to their workspace, name and environment, and never shown again: not in the cockpit, the
 * desktop app, the variables API or the audit log.
 *
 * A deploy workflow reads the secrets its own deployment needs, and only while that deployment runs,
 * with an API key that explicitly holds `secrets:read` (GET /api/v1/deployments/{id}/secrets).
 * Customers who keep secrets in their own manager keep using the other secret:// providers.
 *
 * Pure: no I/O.
 */

export const V19_SECRET_PROVIDER = "v19";
export const MAX_RELEASE_SECRETS = 200;
export const MAX_SECRET_VALUE_BYTES = 32_768;
/** A deployment can read its secrets for this long after it was dispatched, and never once it has finished. */
export const SECRET_READ_WINDOW_MS = 6 * 3_600_000;
/** The API key scope that reads secrets. Never implied by a wildcard: it must be granted by name. */
export const SECRETS_READ_SCOPE = "secrets:read";

const NAME = /^[a-z0-9][a-z0-9._-]{0,62}$/;

/**
 * Secret names are stored in lowercase so a name typed in the UPPER_CASE style of its variable
 * (DB_PASSWORD) is accepted as db_password. Existing deploy workflows match lowercase names only.
 */
export function normalizeSecretName(name: string): string {
  return name.trim().toLowerCase();
}

export type SecretInputError = "invalid_name" | "invalid_value" | "value_too_large";

export function validateSecretInput(name: string, value: string): SecretInputError | null {
  if (!NAME.test(name)) return "invalid_name";
  if (!value || /\u0000/.test(value)) return "invalid_value";
  if (new TextEncoder().encode(value).length > MAX_SECRET_VALUE_BYTES) return "value_too_large";
  return null;
}

/** The encryption context: a ciphertext copied to another workspace, name or environment won't decrypt. */
export function secretContext(organizationId: string, name: string, environmentId: string): string {
  return `release-secret:${organizationId}:${name}:${environmentId || "*"}`;
}

/** The V19 secrets a deployment's variables point at: variable key to secret name. */
export function v19SecretRefs(variables: ReadonlyArray<{ key: string; value: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of variables) {
    const m = /^secret:\/\/v19\/([a-z0-9][a-z0-9._-]{0,62})$/.exec(v.value.trim());
    if (m) out[v.key] = m[1];
  }
  return out;
}

/** For each name, the environment's own secret wins over the workspace-wide one ("" environment). */
export function pickSecrets<T extends { name: string; environmentId: string }>(rows: readonly T[], environmentId: string): Map<string, T> {
  const out = new Map<string, T>();
  for (const r of rows) {
    if (r.environmentId !== "" && r.environmentId !== environmentId) continue;
    const current = out.get(r.name);
    if (!current || (current.environmentId === "" && r.environmentId === environmentId)) out.set(r.name, r);
  }
  return out;
}

export type SecretReadRefusal = "deployment_finished" | "secret_read_window_closed";

/** Whether a deployment may still read its secrets: while it is reserved, queued or running, within the window. */
export function secretReadAllowed(execution: { status: string; createdAt: Date }, now: Date): SecretReadRefusal | null {
  if (!["reserved", "queued", "in_progress", "tracking_unavailable"].includes(execution.status)) return "deployment_finished";
  if (now.getTime() - execution.createdAt.getTime() > SECRET_READ_WINDOW_MS) return "secret_read_window_closed";
  return null;
}
