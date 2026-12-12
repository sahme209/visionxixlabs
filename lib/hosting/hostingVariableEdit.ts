/**
 * Changing one app variable from the terminal (pure): the rules behind POST and DELETE
 * /api/v1/hosting/apps/{app}/env, which `vxl host env add` and `vxl host env rm` call with a `hosting:variables` key.
 * IO: hostingApiStore.ts (changeHostingVariable).
 *
 * Rules:
 * - One variable at a time, in one place: every environment of the app ("*"), one environment, every preview
 *   ("preview") or the previews of one branch ("preview:<branch>"). The same checks
 *   as the cockpit's App variables (name, reserved names, 4,096-character values, 100 per scope) apply.
 * - App variables are plain text. A name or value that looks like a credential is refused unless the caller says
 *   `plain: true`, and the refusal points at V19 Secrets, where credentials belong.
 * - A change applies from the next deploy; nothing running is restarted.
 * - The value is never echoed back or written to the audit trail, only the name and where it was set.
 */
import { looksSecret } from "@/lib/hosting/hostingEnvPaste";
import { isPreviewScope, validateVariables, type AppVariables, type VariablesError } from "@/lib/hosting/hostingOps";

export type VariableEdit =
  | { action: "set"; key: string; value: string; scope: string; plain: boolean }
  | { action: "remove"; key: string; scope: string };

export type VariableChange = "added" | "updated" | "unchanged" | "removed";

export type VariableEditError = VariablesError | "looks_like_secret" | "variable_not_found" | "key_required" | "value_required";

export function planVariableEdit(current: AppVariables, edit: VariableEdit, environmentIds: readonly string[]):
  | { ok: true; next: AppVariables; change: VariableChange }
  | { ok: false; error: VariableEditError; key?: string } {
  const key = edit.key.trim();
  if (!key) return { ok: false, error: "key_required" };
  if (edit.scope !== "*" && !environmentIds.includes(edit.scope) && !isPreviewScope(edit.scope)) return { ok: false, error: "scope_invalid" };
  const next: AppVariables = Object.fromEntries(Object.entries(current).map(([s, m]) => [s, { ...m }]));
  const inScope = next[edit.scope] ?? {};
  if (edit.action === "remove") {
    if (!(key in inScope)) return { ok: false, error: "variable_not_found", key };
    delete inScope[key];
    if (Object.keys(inScope).length) next[edit.scope] = inScope; else delete next[edit.scope];
    return { ok: true, next, change: "removed" };
  }
  if (typeof edit.value !== "string") return { ok: false, error: "value_required", key };
  if (!edit.plain && looksSecret(key, edit.value)) return { ok: false, error: "looks_like_secret", key };
  const before = inScope[key];
  if (before === edit.value) return { ok: true, next: current, change: "unchanged" };
  inScope[key] = edit.value;
  next[edit.scope] = inScope;
  const checked = validateVariables(next, environmentIds);
  if (!checked.ok) return { ok: false, error: checked.error, key: checked.key ?? key };
  return { ok: true, next: checked.value, change: before === undefined ? "added" : "updated" };
}

/** One sentence for the terminal and the audit trail; never the value. */
export function variableEditSentence(change: VariableChange, key: string, where: string): string {
  if (change === "unchanged") return `${key} already has that value in ${where}; nothing changed.`;
  const verb = change === "added" ? "Added" : change === "updated" ? "Changed" : "Removed";
  return `${verb} ${key} in ${where}. It applies from the next deploy.`;
}

export const VARIABLE_EDIT_STATUS: Record<VariableEditError | "app_not_found" | "environment_not_found" | "changed_meanwhile", number> = {
  app_not_found: 404,
  environment_not_found: 404,
  variable_not_found: 404,
  changed_meanwhile: 409,
  looks_like_secret: 422,
  key_required: 422,
  value_required: 422,
  variable_key_invalid: 422,
  variable_key_reserved: 422,
  variable_value_invalid: 422,
  too_many_variables: 422,
  too_many_branches: 422,
  scope_invalid: 422,
};
