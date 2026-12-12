/**
 * Process variables: values a deploy process sets for its own steps, scoped by environment and by step.
 * Pure, no runtime imports (the desktop and the cockpit read it).
 *
 * Scope: `selectors` (env:<slug>, tier:<tier>, key:value; any one matches, none = every environment) and
 * `steps` (step slugs; any one matches, none = every step). Several definitions of one name are allowed:
 * the most specific one that applies wins (a step scope beats any environment scope; env: beats tier:,
 * tier: beats another tag, a tag beats none). Two definitions that apply equally specifically with
 * different values are a conflict, named, never a silent pick.
 *
 * Process variables win over the workspace's variables (they're exported in the step itself). Values are
 * plain configuration; credentials belong in V19 Secrets and are read with #{secret.<name>}.
 */

export const PROCESS_VARIABLE_LIMITS = { variables: 200, valueChars: 4_000, selectors: 10, steps: 20, descriptionChars: 200 } as const;

export interface ProcessVariable {
  name: string;
  value: string;
  scope: { selectors: string[]; steps: string[] };
  description?: string;
}

export interface VariableEnv { slug: string; tier: string; tags: readonly string[] }

export interface ResolvedProcessVariable { name: string; value: string; /** Index in the definition's list. */ index: number; scopeLabel: string }
export interface VariableConflict { name: string; indexes: number[]; message: string }

const NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const SELECTOR = /^[a-z][a-z0-9_-]{0,31}:(\*|[A-Za-z0-9._-]{1,64})$/;
const STEP_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
/** Names the runner sets itself: a process can't override them. */
const RESERVED = /^(V19_|PATH$|HOME$|SHELL$|USER$|PWD$|GITHUB_)/;

export type VariableIssueCode =
  | "variables_invalid" | "too_many_variables" | "variable_name" | "variable_reserved" | "variable_value" | "variable_too_long"
  | "variable_selector" | "variable_step_unknown" | "variable_duplicate" | "variable_description" | "variable_scope_too_wide";

export interface VariableIssue { code: VariableIssueCode; index: number | null; message: string }

function tagsOf(env: VariableEnv): string[] {
  return [...env.tags, `env:${env.slug}`, `tier:${env.tier}`];
}

function hits(tags: readonly string[], selector: string): boolean {
  const i = selector.indexOf(":");
  if (i < 1) return false;
  const key = selector.slice(0, i), value = selector.slice(i + 1);
  return tags.some((t) => { const j = t.indexOf(":"); return j > 0 && t.slice(0, j) === key && (value === "*" || t.slice(j + 1) === value); });
}

function selectorRank(selector: string): number {
  if (selector.startsWith("env:")) return 3;
  if (selector.startsWith("tier:")) return 2;
  return 1;
}

/** How specifically a definition applies here, or null when it doesn't. */
export function variableRank(v: ProcessVariable, env: VariableEnv, stepSlug: string | null): number | null {
  const sels = v.scope?.selectors ?? [];
  const steps = v.scope?.steps ?? [];
  let envRank = 0;
  if (sels.length) {
    const tags = tagsOf(env);
    const matched = sels.filter((s) => hits(tags, s));
    if (!matched.length) return null;
    envRank = Math.max(...matched.map(selectorRank));
  }
  if (steps.length) {
    if (!stepSlug || !steps.includes(stepSlug)) return null;
    return 10 + envRank;
  }
  return envRank;
}

export function variableScopeLabel(v: ProcessVariable): string {
  const parts: string[] = [];
  const sels = v.scope?.selectors ?? [];
  const steps = v.scope?.steps ?? [];
  parts.push(sels.length ? sels.map((s) => s.startsWith("env:") ? s.slice(4) : s.startsWith("tier:") ? `${s.slice(5)} tier` : s).join(" or ") : "every environment");
  if (steps.length) parts.push(`step ${steps.join(" or ")}`);
  return parts.join(", ");
}

/**
 * The value each name has for one step in one environment (stepSlug null = the environment as a whole,
 * which leaves step-scoped definitions out). Conflicts are names whose winning definitions disagree.
 */
export function resolveProcessVariables(vars: readonly ProcessVariable[] | undefined, env: VariableEnv, stepSlug: string | null): { resolved: ResolvedProcessVariable[]; conflicts: VariableConflict[] } {
  const best = new Map<string, Array<{ v: ProcessVariable; index: number; rank: number }>>();
  (vars ?? []).forEach((v, index) => {
    const rank = variableRank(v, env, stepSlug);
    if (rank === null) return;
    const list = best.get(v.name) ?? [];
    if (!list.length || rank > list[0]!.rank) best.set(v.name, [{ v, index, rank }]);
    else if (rank === list[0]!.rank) list.push({ v, index, rank });
  });
  const resolved: ResolvedProcessVariable[] = [];
  const conflicts: VariableConflict[] = [];
  for (const [name, list] of [...best.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const values = new Set(list.map((x) => x.v.value));
    if (values.size > 1) {
      conflicts.push({ name, indexes: list.map((x) => x.index), message: `${name} has ${list.length} values that apply equally here (${list.map((x) => variableScopeLabel(x.v)).join("; ")}). Narrow one of them so V19 knows which to use.` });
      continue;
    }
    resolved.push({ name, value: list[0]!.v.value, index: list[0]!.index, scopeLabel: variableScopeLabel(list[0]!.v) });
  }
  return { resolved, conflicts };
}

/** Every definition that could apply anywhere in this environment (for the plan digest and change impact). */
export function variablesTouching(vars: readonly ProcessVariable[] | undefined, env: VariableEnv): ProcessVariable[] {
  return (vars ?? []).filter((v) => {
    const sels = v.scope?.selectors ?? [];
    return !sels.length || sels.some((s) => hits(tagsOf(env), s));
  });
}

/** Shape checks. Credential-looking values are refused by the store, which has the shared detector. */
export function validateProcessVariables(vars: unknown, stepSlugs: ReadonlySet<string>): VariableIssue[] {
  const out: VariableIssue[] = [];
  if (vars === undefined) return out;
  if (!Array.isArray(vars)) return [{ code: "variables_invalid", index: null, message: "Process variables must be a list." }];
  if (vars.length > PROCESS_VARIABLE_LIMITS.variables) out.push({ code: "too_many_variables", index: null, message: `A process has at most ${PROCESS_VARIABLE_LIMITS.variables} variables.` });
  const seen = new Map<string, number>();
  vars.forEach((raw, index) => {
    const v = raw as ProcessVariable;
    const p = (code: VariableIssueCode, message: string) => out.push({ code, index, message });
    if (!v || typeof v !== "object") { p("variables_invalid", `Variable ${index + 1} isn't a variable.`); return; }
    if (typeof v.name !== "string" || !NAME.test(v.name)) { p("variable_name", `"${String(v.name ?? "")}" isn't a variable name: upper-case letters, digits and underscores, like DATABASE_HOST.`); return; }
    if (RESERVED.test(v.name)) p("variable_reserved", `${v.name} is set by the V19 Runner itself; choose another name.`);
    if (typeof v.value !== "string") p("variable_value", `${v.name} needs a text value.`);
    else if (v.value.length > PROCESS_VARIABLE_LIMITS.valueChars) p("variable_too_long", `${v.name} is longer than ${PROCESS_VARIABLE_LIMITS.valueChars} characters.`);
    if (v.description !== undefined && (typeof v.description !== "string" || v.description.length > PROCESS_VARIABLE_LIMITS.descriptionChars)) p("variable_description", `${v.name}'s description is at most ${PROCESS_VARIABLE_LIMITS.descriptionChars} characters.`);
    const sels = v.scope?.selectors, steps = v.scope?.steps;
    if (!Array.isArray(sels) || !Array.isArray(steps)) { p("variables_invalid", `${v.name} has no valid scope.`); return; }
    if (sels.length > PROCESS_VARIABLE_LIMITS.selectors || steps.length > PROCESS_VARIABLE_LIMITS.steps) p("variable_scope_too_wide", `${v.name} names at most ${PROCESS_VARIABLE_LIMITS.selectors} environment choices and ${PROCESS_VARIABLE_LIMITS.steps} steps.`);
    for (const s of sels) if (typeof s !== "string" || !SELECTOR.test(s)) p("variable_selector", `${v.name}: "${String(s)}" isn't env:<slug>, tier:<tier> or key:value.`);
    for (const s of steps) if (typeof s !== "string" || !STEP_SLUG.test(s) || !stepSlugs.has(s)) p("variable_step_unknown", `${v.name} is scoped to the step "${String(s)}", which isn't in this process.`);
    const key = `${v.name}|${[...sels].sort().join(",")}|${[...steps].sort().join(",")}`;
    if (seen.has(key)) p("variable_duplicate", `${v.name} is defined twice with the same scope (${variableScopeLabel(v)}).`);
    seen.set(key, index);
  });
  return out;
}

/** Plain list of what changed between two versions' variables, by name. Values never appear. */
export function diffProcessVariables(before: readonly ProcessVariable[] | undefined, after: readonly ProcessVariable[] | undefined): Array<{ name: string; change: "added" | "removed" | "changed" }> {
  const key = (v: ProcessVariable) => `${v.name}|${[...v.scope.selectors].sort().join(",")}|${[...v.scope.steps].sort().join(",")}`;
  const b = new Map((before ?? []).map((v) => [key(v), v]));
  const a = new Map((after ?? []).map((v) => [key(v), v]));
  const out = new Map<string, "added" | "removed" | "changed">();
  for (const [k, v] of a) {
    const prev = b.get(k);
    if (!prev) out.set(v.name, out.has(v.name) ? "changed" : "added");
    else if (prev.value !== v.value || (prev.description ?? "") !== (v.description ?? "")) out.set(v.name, "changed");
  }
  for (const [k, v] of b) if (!a.has(k)) out.set(v.name, out.has(v.name) ? "changed" : "removed");
  return [...out.entries()].sort(([x], [y]) => x.localeCompare(y)).map(([name, change]) => ({ name, change }));
}
