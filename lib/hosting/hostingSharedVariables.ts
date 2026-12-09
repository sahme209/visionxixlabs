/**
 * Shared variables: one plain value kept once for the workspace and linked to many V19 Hosting apps (Hosting →
 * Shared variables), like a database host or an analytics id every app needs. Pure.
 *
 * Layering, later winning: the environment's own variables, then shared variables for all environments, shared for
 * this environment, then the app's own variables (all environments, this environment). An app's own variable with the
 * same name always beats a shared one, so linking never silently changes an app that already set its own value.
 * Previews also get shared variables scoped "preview". Never secrets: V19 secrets stay per app.
 */
import { PREVIEW_SCOPE, variableKeyProblem, type AppVariables } from "@/lib/hosting/hostingOps";

export interface SharedVariable {
  id: string;
  key: string;
  value: string;
  /** "*" (every environment), an environment id, or "preview" (every preview). */
  scope: string;
  /** Apps that get it. */
  appIds: string[];
  updatedAt: string;
}

export const MAX_SHARED_VARIABLES = 200;
export const MAX_SHARED_APPS = 100;

export type SharedVariableError =
  | "variable_key_invalid" | "variable_key_reserved" | "variable_value_invalid" | "scope_invalid"
  | "app_invalid" | "too_many_apps" | "too_many_shared_variables";

export interface SharedVariableInput { key: string; value: string; scope: string; appIds: string[] }

/** Checks one shared variable against the workspace's environments and apps. */
export function validateSharedVariable(
  raw: unknown,
  known: { environmentIds: readonly string[]; appIds: readonly string[] },
): { ok: true; value: SharedVariableInput } | { ok: false; error: SharedVariableError } {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const key = typeof o.key === "string" ? o.key.trim() : "";
  const problem = variableKeyProblem(key);
  if (problem) return { ok: false, error: problem };
  const value = o.value;
  if (typeof value !== "string" || value.length > 4096 || value.includes("\u0000")) return { ok: false, error: "variable_value_invalid" };
  const scope = typeof o.scope === "string" ? o.scope : "*";
  if (scope !== "*" && scope !== PREVIEW_SCOPE && !known.environmentIds.includes(scope)) return { ok: false, error: "scope_invalid" };
  if (!Array.isArray(o.appIds)) return { ok: false, error: "app_invalid" };
  const appIds = [...new Set(o.appIds)];
  if (appIds.length > MAX_SHARED_APPS) return { ok: false, error: "too_many_apps" };
  if (!appIds.every((id): id is string => typeof id === "string" && known.appIds.includes(id))) return { ok: false, error: "app_invalid" };
  return { ok: true, value: { key, value, scope, appIds: appIds.sort() } };
}

/** The shared variables one app gets, shaped like app variables (scope → key → value). */
export function sharedLayerFor(shared: readonly SharedVariable[], appId: string): AppVariables {
  const out: AppVariables = {};
  for (const v of shared) {
    if (!v.appIds.includes(appId)) continue;
    (out[v.scope] ??= {})[v.key] = v.value;
  }
  return out;
}

/**
 * The app's variables with the shared layer underneath, so that the app's own value always wins: a shared value
 * scoped to one environment (or to previews) is left out where the app sets the same name for all environments,
 * because that scope is applied after "*" by `mergeConfig`/`previewConfig`.
 */
export function withShared(sharedLayer: AppVariables, appVariables: AppVariables): AppVariables {
  const appAll = appVariables["*"] ?? {};
  const out: AppVariables = {};
  for (const [scope, values] of Object.entries(sharedLayer)) {
    const kept = Object.fromEntries(Object.entries(values).filter(([k]) => scope === "*" || appAll[k] === undefined));
    if (Object.keys(kept).length) out[scope] = kept;
  }
  for (const [scope, values] of Object.entries(appVariables)) out[scope] = { ...(out[scope] ?? {}), ...values };
  return out;
}

/** Linked apps whose own variable of the same name (same scope, or all environments) hides this shared one. */
export function overriddenIn(v: SharedVariable, appVariablesById: Record<string, AppVariables>): string[] {
  return v.appIds.filter((id) => {
    const own = appVariablesById[id] ?? {};
    return own[v.scope]?.[v.key] !== undefined || own["*"]?.[v.key] !== undefined;
  });
}

/** Plain words for a change, for the audit log and the API answer: names only, never values. */
export function sharedChangeSummary(
  kind: "saved" | "removed",
  v: { key: string; scope: string; appIds: string[] },
  scopeName: string,
  previousAppIds: string[] | null,
): string {
  const apps = (n: number) => `${n} ${n === 1 ? "app" : "apps"}`;
  if (kind === "removed") return `Removed shared variable ${v.key} (${scopeName}) from ${apps(v.appIds.length)}; it leaves them on their next deploy`;
  if (!previousAppIds) return `Added shared variable ${v.key} (${scopeName}) to ${apps(v.appIds.length)}; it reaches them on their next deploy`;
  const added = v.appIds.filter((id) => !previousAppIds.includes(id)).length;
  const removed = previousAppIds.filter((id) => !v.appIds.includes(id)).length;
  const links = added || removed ? ` (${added} linked, ${removed} unlinked)` : "";
  return `Updated shared variable ${v.key} (${scopeName}), now on ${apps(v.appIds.length)}${links}; it applies from their next deploy`;
}

/** HTTP status for each refusal of a save. */
export const SHARED_VARIABLE_STATUS: Record<string, number> = {
  shared_variable_not_found: 404, shared_variable_exists: 409, changed_elsewhere: 409, too_many_shared_variables: 409,
  looks_like_secret: 422, variable_key_invalid: 422, variable_key_reserved: 422, variable_value_invalid: 422,
  scope_invalid: 422, app_invalid: 422, too_many_apps: 422,
};
