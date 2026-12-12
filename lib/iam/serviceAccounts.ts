/**
 * Service accounts: a named workspace identity that owns API keys, so a pipeline's keys don't stop
 * working (or change hands) when the person who made them leaves. Pure rules, no imports.
 *
 * A service account is a member with a fixed role and no way to sign in: its address is on the
 * reserved `.invalid` domain, it has no password and no linked sign-in, and sign-in refuses it.
 * It can never be an owner or admin, so a key can't carry more than the role an admin chose.
 */

export const SERVICE_ACCOUNT_DOMAIN = "service-account.v19.invalid";
export const SERVICE_ACCOUNT_ROLES = ["operator", "security_reviewer", "finance_viewer", "read_only"] as const;
export type ServiceAccountRole = (typeof SERVICE_ACCOUNT_ROLES)[number];
export const MAX_SERVICE_ACCOUNTS = 25;

export const SERVICE_ROLE_LABEL: Record<ServiceAccountRole, string> = {
  operator: "Operator (can deploy)",
  security_reviewer: "Security reviewer",
  finance_viewer: "Finance viewer",
  read_only: "Read only",
};

export function serviceAccountEmail(id: string): string {
  return `svc-${id.toLowerCase()}@${SERVICE_ACCOUNT_DOMAIN}`;
}

export function isServiceAccountEmail(email: string | null | undefined): boolean {
  return typeof email === "string" && email.trim().toLowerCase().endsWith(`@${SERVICE_ACCOUNT_DOMAIN}`);
}

export type ServiceAccountInput = { name: string; role: ServiceAccountRole };
export type ServiceAccountRefusal = "name_invalid" | "role_not_allowed" | "too_many_service_accounts" | "name_taken";

export function validateServiceAccount(
  raw: { name?: unknown; role?: unknown },
  existing: { names: readonly string[]; active: number },
): { ok: true; value: ServiceAccountInput } | { ok: false; error: ServiceAccountRefusal } {
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 3 || name.length > 60 || !/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(name)) return { ok: false, error: "name_invalid" };
  const role = raw.role === undefined ? "operator" : raw.role;
  if (typeof role !== "string" || !(SERVICE_ACCOUNT_ROLES as readonly string[]).includes(role)) return { ok: false, error: "role_not_allowed" };
  if (existing.active >= MAX_SERVICE_ACCOUNTS) return { ok: false, error: "too_many_service_accounts" };
  if (existing.names.some((n) => n.toLowerCase() === name.toLowerCase())) return { ok: false, error: "name_taken" };
  return { ok: true, value: { name, role: role as ServiceAccountRole } };
}

/** Who a rotated key belongs to: a service account's key stays with the service account. */
export function rotatedKeyOwner(oldCreatedBy: string, actorEmail: string): string {
  return isServiceAccountEmail(oldCreatedBy) ? oldCreatedBy : actorEmail;
}

export const SERVICE_ACCOUNT_ERROR_TEXT: Record<string, string> = {
  name_invalid: "Use 3 to 60 letters, numbers, spaces, dots, dashes or underscores.",
  role_not_allowed: "A service account can be an operator, security reviewer, finance viewer or read only, never an owner or admin.",
  too_many_service_accounts: `A workspace can have up to ${MAX_SERVICE_ACCOUNTS} service accounts.`,
  name_taken: "A service account with that name already exists.",
  service_account_not_found: "That service account no longer exists or was switched off.",
  service_accounts_unavailable: "Service accounts couldn't be loaded right now. Nothing was changed.",
};
