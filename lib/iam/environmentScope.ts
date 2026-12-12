/**
 * Custom roles limited to chosen environments (pure rules, no imports).
 *
 * A custom role can name the environments its members may deploy to, roll back in and approve for.
 * No list (null) means every environment, as before. Owners and admins are never limited: a custom role
 * only applies to operators, security reviewers, finance viewers and read-only members.
 */

export const MAX_SCOPED_ENVIRONMENTS = 50;

/** What a member's role allows: every environment, only some, or not known right now. */
export type MemberEnvironmentScope = { environmentIds: string[] | null } | "unavailable";

export const ENVIRONMENT_SCOPE_ERRORS = {
  environment_outside_role: "Your role doesn't cover this environment. Ask an owner or admin to add it to your role, or to do this for you.",
  role_scope_unavailable: "V19 couldn't read which environments your role covers, so it didn't go ahead. Try again in a minute.",
  environments_invalid: "Pick environments from this workspace, at most 50.",
} as const;

/** Checks a list from the editor: unique ids of this workspace's environments; an empty list means every environment. */
export function parseScopeInput(input: unknown, known: readonly string[]): { ok: true; environmentIds: string[] } | { ok: false; error: "environments_invalid" } {
  if (!Array.isArray(input) || input.length > MAX_SCOPED_ENVIRONMENTS) return { ok: false, error: "environments_invalid" };
  const knownSet = new Set(known);
  if (input.some((id) => typeof id !== "string" || !knownSet.has(id))) return { ok: false, error: "environments_invalid" };
  const ids = [...new Set(input as string[])];
  return { ok: true, environmentIds: known.filter((id) => ids.includes(id)) };
}

/** Whether the scope lets the member act on this environment. Not known is never yes. */
export function scopeAllows(scope: MemberEnvironmentScope, environmentId: string): "yes" | "no" | "unknown" {
  if (scope === "unavailable") return "unknown";
  if (scope.environmentIds === null) return "yes";
  return scope.environmentIds.includes(environmentId) ? "yes" : "no";
}

/** The refusal for an action on an environment, or null when the role covers it. */
export function scopeRefusal(scope: MemberEnvironmentScope, environmentId: string): { status: 403 | 503; error: keyof typeof ENVIRONMENT_SCOPE_ERRORS; message: string } | null {
  const allowed = scopeAllows(scope, environmentId);
  if (allowed === "yes") return null;
  if (allowed === "unknown") return { status: 503, error: "role_scope_unavailable", message: ENVIRONMENT_SCOPE_ERRORS.role_scope_unavailable };
  return { status: 403, error: "environment_outside_role", message: ENVIRONMENT_SCOPE_ERRORS.environment_outside_role };
}

/** One line for the roles list: which environments a role covers, by name. Unknown ids are left out. */
export function scopeSentence(environmentIds: readonly string[] | null, names: Readonly<Record<string, string>>): string {
  if (environmentIds === null || environmentIds.length === 0) return "Every environment";
  const named = environmentIds.map((id) => names[id]).filter((n): n is string => Boolean(n));
  if (named.length === 0) return "No environments (the ones it named were removed)";
  if (named.length <= 3) return `Only ${named.join(", ")}`;
  return `Only ${named.slice(0, 3).join(", ")} and ${named.length - 3} more`;
}

/** Ids a stored scope still names that no longer exist, so the editor can say so. */
export function staleScopeIds(environmentIds: readonly string[] | null, known: readonly string[]): string[] {
  if (!environmentIds) return [];
  const knownSet = new Set(known);
  return environmentIds.filter((id) => !knownSet.has(id));
}
