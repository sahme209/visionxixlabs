/**
 * Deploy processes (pure). A process is the ordered list of steps a deploy runs, the way Octopus Deploy
 * describes one: steps that wait for the one before or run in parallel with it, a run condition, the
 * environments a step runs in, required steps that can't be skipped, rolling steps across targets,
 * manual interventions and output variables one step hands to a later one.
 *
 * Where V19 goes further, by design:
 *  - Outputs are declared. A step names the outputs it sets, so a later step that reads one is checked
 *    when the process is saved: the producer must exist, run before it (never alongside it), declare that
 *    output, and run in every environment the reader runs in. Octopus finds these mistakes mid-deploy.
 *  - Steps keep a stable id, so a rename never breaks a reference: references are written by slug and
 *    rewritten by `renameStep`.
 *  - A manual intervention can't be answered by the person who started the deploy (separation of duties)
 *    unless the step says otherwise, and it has a time limit after which the deploy stops.
 *  - The plan for an environment is computed before anything runs (`planForEnvironment`), and the change a
 *    new version makes to each environment's plan is computed too (`changeImpact`), so editing what runs
 *    in production is itself a governed change.
 *
 * No runtime imports: read by the cockpit, the desktop app and the server.
 */
import { diffProcessVariables, validateProcessVariables, variablesTouching, type ProcessVariable } from "./processVariables";
import { validateSubstitution, type FileSubstitution } from "./fileSubstitution";

export const PROCESS_LIMITS = { steps: 50, nameChars: 80, scriptChars: 20_000, outputs: 20, selectors: 10, instructionsChars: 2_000, windowSize: 100, timeoutMinutes: 720 } as const;

export const STEP_KINDS = ["script", "manual_intervention", "health_check", "wait", "substitute_files", "verify"] as const;
export type StepKind = (typeof STEP_KINDS)[number];
export const START_TRIGGERS = ["after_previous", "with_previous"] as const;
export type StartTrigger = (typeof START_TRIGGERS)[number];
export const RUN_WHEN = ["success", "failure", "always", "expression"] as const;
export type RunWhen = (typeof RUN_WHEN)[number];
export const ON_FAILURE = ["stop", "ask", "continue"] as const;
/** stop = the deploy fails; ask = guided failure, a person chooses retry, skip or stop; continue = carry on (never for a required step). */
export type OnFailure = (typeof ON_FAILURE)[number];
export const SHELLS = ["bash", "pwsh"] as const;
export type Shell = (typeof SHELLS)[number];

export interface StepScope {
  /** all = every environment; only = only matching ones; skip = every environment except matching ones. */
  mode: "all" | "only" | "skip";
  /** Each selector is `env:<slug>`, `tier:<tier>` or an environment tag `key:value` (`key:*` matches any value). */
  selectors: string[];
}

export interface TemplateUse { id: string; version: number; parameters: Record<string, string> }

export interface ProcessStep {
  /** Stable, never changes: `stp_` + random. */
  id: string;
  /** How other steps refer to this one: lower-case letters, digits and dashes. Unique in the process. */
  slug: string;
  name: string;
  kind: StepKind;
  startTrigger: StartTrigger;
  runWhen: RunWhen;
  /** Only for runWhen "expression". */
  expression?: string;
  scope: StepScope;
  required: boolean;
  onFailure: OnFailure;
  timeoutMinutes: number;
  /** Target roles the step runs on (empty = once, on the environment's runner). */
  roles: string[];
  /** Rolling: how many targets at a time. Absent = all matching targets at once. */
  windowSize?: number;
  /** Outputs this step sets with `##v19[set-output name=NAME]value`. */
  outputs: string[];
  script?: { shell: Shell; body: string };
  manual?: { instructions: string; responsibleGroupId: string | null; allowDeployer: boolean };
  healthCheck?: { url: string; expectStatus: number; attempts: number; intervalSeconds: number };
  waitSeconds?: number;
  /** A verify step: after the steps before it, V19 Watch must say healthy for this many minutes (5–120) before the next step. */
  verify?: { minutes: number };
  /** For kind "substitute_files": which files to fill, and how. */
  files?: FileSubstitution;
  /** Environment variables for a script step (template parameters arrive here as V19_PARAM_<NAME>). Values may hold references. */
  env?: Record<string, string>;
  /** Set when the step came from a step template: the body above is the expanded template. */
  template?: TemplateUse;
}

export interface ProcessDefinition {
  steps: ProcessStep[];
  /** Variables the process sets for its own steps, scoped by environment and step (processVariables.ts). */
  variables?: ProcessVariable[];
}

export interface EnvironmentFacts { id: string; slug: string; name: string; tier: string; tags: string[] }

export interface Issue { level: "error" | "warning"; stepSlug: string | null; code: string; message: string }

// ---------- references ----------

/** `#{steps.<slug>.outputs.<name>}`, `#{vars.<name>}`, `#{v19.<name>}`, and Octopus' `#{Octopus.Action[<Step name>].Output.<name>}`. */
const REF = /#\{\s*([^}]+?)\s*\}/g;
const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;
const OUTPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

export type Reference =
  | { kind: "output"; step: string; output: string; octopus: boolean; raw: string }
  | { kind: "var"; name: string; raw: string }
  | { kind: "v19"; name: string; raw: string }
  | { kind: "secret"; name: string; raw: string }
  | { kind: "unknown"; raw: string };

export function parseReference(inner: string, stepsByName: ReadonlyMap<string, string> = new Map()): Reference {
  const raw = inner.trim();
  let m = /^steps\.([a-z0-9-]+)\.outputs\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(raw);
  if (m) return { kind: "output", step: m[1]!, output: m[2]!, octopus: false, raw };
  m = /^Octopus\.Action\[([^\]]+)\]\.Output\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(raw);
  if (m) return { kind: "output", step: stepsByName.get(m[1]!.trim().toLowerCase()) ?? m[1]!.trim(), output: m[2]!, octopus: true, raw };
  m = /^vars\.([A-Za-z_][A-Za-z0-9_.-]*)$/.exec(raw);
  if (m) return { kind: "var", name: m[1]!, raw };
  m = /^secrets\.([A-Za-z_][A-Za-z0-9_.-]{0,99})$/.exec(raw);
  if (m) return { kind: "secret", name: m[1]!, raw };
  m = /^v19\.(environment|environment_tier|commit|repository|release|tenant|deployer|execution)$/.exec(raw);
  if (m) return { kind: "v19", name: m[1]!, raw };
  return { kind: "unknown", raw };
}

/** Every text in a step that can hold references. */
export function stepTexts(step: ProcessStep): string[] {
  const out: string[] = [];
  if (step.script) out.push(step.script.body);
  if (step.healthCheck) out.push(step.healthCheck.url);
  if (step.manual) out.push(step.manual.instructions);
  if (step.expression) out.push(step.expression);
  if (step.env) out.push(...Object.values(step.env));
  return out;
}

export function referencesIn(text: string, stepsByName: ReadonlyMap<string, string> = new Map()): Reference[] {
  const refs: Reference[] = [];
  for (const m of text.matchAll(REF)) refs.push(parseReference(m[1]!, stepsByName));
  // Expressions may name outputs and variables without #{...}.
  return refs;
}

function namesMap(steps: readonly ProcessStep[]): Map<string, string> {
  return new Map(steps.map((s) => [s.name.trim().toLowerCase(), s.slug]));
}

// ---------- scope ----------

export function environmentTags(env: EnvironmentFacts): string[] {
  return [...env.tags, `env:${env.slug}`, `tier:${env.tier}`];
}

export function selectorValid(selector: string): boolean {
  return /^[a-z][a-z0-9_-]{0,31}:(\*|[A-Za-z0-9._-]{1,64})$/.test(selector);
}

function selectorHits(tags: readonly string[], selector: string): boolean {
  const i = selector.indexOf(":");
  if (i < 1) return false;
  const key = selector.slice(0, i), value = selector.slice(i + 1);
  return tags.some((t) => { const j = t.indexOf(":"); return j > 0 && t.slice(0, j) === key && (value === "*" || t.slice(j + 1) === value); });
}

export function stepRunsIn(step: ProcessStep, env: EnvironmentFacts): boolean {
  if (step.scope.mode === "all") return true;
  const tags = environmentTags(env);
  const hit = step.scope.selectors.some((s) => selectorHits(tags, s));
  return step.scope.mode === "only" ? hit : !hit;
}

export function scopeSentence(scope: StepScope): string {
  if (scope.mode === "all" || !scope.selectors.length) return "Every environment";
  const list = scope.selectors.map((s) => s.startsWith("env:") ? s.slice(4) : s.startsWith("tier:") ? `${s.slice(5)} tier` : s).join(", ");
  return scope.mode === "only" ? `Only ${list}` : `Every environment except ${list}`;
}

// ---------- run-condition expressions ----------
// Grammar: or := and ('||' and)* ; and := not ('&&' not)* ; not := '!' not | cmp ; cmp := atom (('=='|'!=') atom)? ;
// atom := '(' or ')' | string | 'true' | 'false' | name. Names: deployment.failed, environment.slug, environment.tier,
// vars.X, steps.<slug>.outputs.X, tenant.slug. Nothing else is evaluated: no functions, no code.

type Tok = { t: "op"; v: string } | { t: "str"; v: string } | { t: "name"; v: string };

function tokenize(src: string): Tok[] | null {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) { i++; continue; }
    const two = src.slice(i, i + 2);
    if (two === "&&" || two === "||" || two === "==" || two === "!=") { out.push({ t: "op", v: two }); i += 2; continue; }
    if (c === "!" || c === "(" || c === ")") { out.push({ t: "op", v: c }); i++; continue; }
    if (c === '"' || c === "'") {
      const end = src.indexOf(c, i + 1);
      if (end < 0) return null;
      out.push({ t: "str", v: src.slice(i + 1, end) }); i = end + 1; continue;
    }
    const m = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(src.slice(i));
    if (!m) return null;
    out.push({ t: "name", v: m[0] }); i += m[0].length;
  }
  return out;
}

type Node = { k: "lit"; v: string } | { k: "name"; v: string } | { k: "not"; a: Node } | { k: "bin"; op: string; a: Node; b: Node };

export function parseExpression(src: string): { ok: true; node: Node; names: string[] } | { ok: false; error: string } {
  if (src.length > 500) return { ok: false, error: "The condition is longer than 500 characters." };
  const toks = tokenize(src);
  if (!toks || !toks.length) return { ok: false, error: "The condition can't be read." };
  let p = 0;
  const names: string[] = [];
  const peek = () => toks[p];
  const isOp = (v: string) => { const t = peek(); return t?.t === "op" && t.v === v; };
  function atom(): Node | null {
    const t = peek();
    if (!t) return null;
    if (t.t === "op" && t.v === "(") { p++; const n = or(); if (!n || !isOp(")")) return null; p++; return n; }
    if (t.t === "str") { p++; return { k: "lit", v: t.v }; }
    if (t.t === "name") {
      p++;
      if (t.v === "true" || t.v === "false") return { k: "lit", v: t.v };
      if (!/^(deployment\.failed|environment\.(slug|tier)|tenant\.slug|vars\.[A-Za-z_][A-Za-z0-9_.-]*|steps\.[a-z0-9-]+\.outputs\.[A-Za-z_][A-Za-z0-9_]*)$/.test(t.v)) return null;
      names.push(t.v);
      return { k: "name", v: t.v };
    }
    return null;
  }
  function cmp(): Node | null {
    const a = atom(); if (!a) return null;
    if (isOp("==") || isOp("!=")) { const op = (peek() as { v: string }).v; p++; const b = atom(); if (!b) return null; return { k: "bin", op, a, b }; }
    return a;
  }
  function not(): Node | null { if (isOp("!")) { p++; const a = not(); return a ? { k: "not", a } : null; } return cmp(); }
  function and(): Node | null { let a = not(); while (a && isOp("&&")) { p++; const b = not(); if (!b) return null; a = { k: "bin", op: "&&", a, b }; } return a; }
  function or(): Node | null { let a = and(); while (a && isOp("||")) { p++; const b = and(); if (!b) return null; a = { k: "bin", op: "||", a, b }; } return a; }
  const node = or();
  if (!node || p !== toks.length) return { ok: false, error: "The condition can't be read. Use names like vars.X or steps.migrate.outputs.version, quotes, ==, !=, &&, || and !." };
  return { ok: true, node, names };
}

const truthy = (v: string) => v !== "" && v !== "false" && v !== "0";

/** Evaluate with known values. A name with no value is empty text, and is listed in `unresolved`. */
export function evaluateExpression(src: string, values: Readonly<Record<string, string>>): { ok: true; value: boolean; unresolved: string[] } | { ok: false; error: string } {
  const parsed = parseExpression(src);
  if (!parsed.ok) return parsed;
  const unresolved: string[] = [];
  const val = (n: Node): string => {
    if (n.k === "lit") return n.v;
    if (n.k === "name") { if (!(n.v in values)) { unresolved.push(n.v); return ""; } return values[n.v]!; }
    if (n.k === "not") return truthy(val(n.a)) ? "false" : "true";
    if (n.op === "==") return val(n.a) === val(n.b) ? "true" : "false";
    if (n.op === "!=") return val(n.a) !== val(n.b) ? "true" : "false";
    if (n.op === "&&") return truthy(val(n.a)) && truthy(val(n.b)) ? "true" : "false";
    return truthy(val(n.a)) || truthy(val(n.b)) ? "true" : "false";
  };
  return { ok: true, value: truthy(val(parsed.node)), unresolved: [...new Set(unresolved)] };
}

// ---------- structure ----------

/** Steps grouped into stages: a stage is a step plus every following step that starts with it. */
export function stagesOf<T extends Pick<ProcessStep, "startTrigger">>(steps: readonly T[]): T[][] {
  const stages: T[][] = [];
  for (const s of steps) {
    if (s.startTrigger === "with_previous" && stages.length) stages[stages.length - 1]!.push(s);
    else stages.push([s]);
  }
  return stages;
}

function stageIndex(steps: readonly ProcessStep[]): Map<string, number> {
  const idx = new Map<string, number>();
  stagesOf(steps).forEach((stage, i) => stage.forEach((s) => idx.set(s.slug, i)));
  return idx;
}

/** Can the producer be absent where the reader runs? Returns the environments (by slug) where it would be. */
function producerGaps(producer: ProcessStep, reader: ProcessStep, environments: readonly EnvironmentFacts[]): string[] {
  return environments.filter((e) => stepRunsIn(reader, e) && !stepRunsIn(producer, e)).map((e) => e.slug);
}

// ---------- validation ----------

export function validateProcess(def: ProcessDefinition, environments: readonly EnvironmentFacts[] = []): Issue[] {
  const issues: Issue[] = [];
  const err = (stepSlug: string | null, code: string, message: string) => issues.push({ level: "error", stepSlug, code, message });
  const warn = (stepSlug: string | null, code: string, message: string) => issues.push({ level: "warning", stepSlug, code, message });
  const steps = def.steps;
  if (!Array.isArray(steps)) { err(null, "steps_invalid", "The process has no step list."); return issues; }
  if (steps.length > PROCESS_LIMITS.steps) err(null, "too_many_steps", `A process has at most ${PROCESS_LIMITS.steps} steps.`);
  const slugs = new Set<string>(), ids = new Set<string>(), names = new Set<string>();
  steps.forEach((s, i) => {
    const at = s.slug || `step ${i + 1}`;
    if (!/^stp_[A-Za-z0-9]{6,32}$/.test(s.id ?? "")) err(at, "id_invalid", `Step ${i + 1} has no valid id.`);
    else if (ids.has(s.id)) err(at, "id_duplicate", `Two steps share the id ${s.id}.`);
    ids.add(s.id);
    if (!SLUG.test(s.slug ?? "")) err(at, "slug_invalid", `"${s.slug}" isn't a valid short name: lower-case letters, digits and dashes, up to 40.`);
    else if (slugs.has(s.slug)) err(at, "slug_duplicate", `Two steps are called ${s.slug}.`);
    slugs.add(s.slug);
    const name = (s.name ?? "").trim();
    if (!name || name.length > PROCESS_LIMITS.nameChars) err(at, "name_invalid", `Step ${i + 1} needs a name of 1–${PROCESS_LIMITS.nameChars} characters.`);
    else if (names.has(name.toLowerCase())) err(at, "name_duplicate", `Two steps are named "${name}".`);
    names.add(name.toLowerCase());
    if (!STEP_KINDS.includes(s.kind)) { err(at, "kind_invalid", `Step ${at} has an unknown kind.`); return; }
    if (!START_TRIGGERS.includes(s.startTrigger)) err(at, "start_invalid", `Step ${at} has an unknown start.`);
    if (i === 0 && s.startTrigger === "with_previous") err(at, "first_parallel", "The first step can't run in parallel with a step before it.");
    if (!RUN_WHEN.includes(s.runWhen)) err(at, "run_when_invalid", `Step ${at} has an unknown run condition.`);
    if (s.runWhen === "expression") {
      const parsed = parseExpression(s.expression ?? "");
      if (!parsed.ok) err(at, "expression_invalid", parsed.error);
    }
    if (!ON_FAILURE.includes(s.onFailure)) err(at, "on_failure_invalid", `Step ${at} has an unknown failure choice.`);
    if (s.required && s.onFailure === "continue") err(at, "required_continue", `${name || at} is required, so a failure can't be ignored. Choose stop or ask.`);
    if (!Number.isInteger(s.timeoutMinutes) || s.timeoutMinutes < 1 || s.timeoutMinutes > PROCESS_LIMITS.timeoutMinutes) err(at, "timeout_invalid", `Time limit must be 1–${PROCESS_LIMITS.timeoutMinutes} minutes.`);
    if (!s.scope || !["all", "only", "skip"].includes(s.scope.mode) || !Array.isArray(s.scope.selectors)) err(at, "scope_invalid", `Step ${at} has an invalid environment choice.`);
    else {
      if (s.scope.selectors.length > PROCESS_LIMITS.selectors) err(at, "scope_too_many", `At most ${PROCESS_LIMITS.selectors} environment choices per step.`);
      for (const sel of s.scope.selectors) if (!selectorValid(sel)) err(at, "selector_invalid", `"${sel}" isn't env:<slug>, tier:<tier> or key:value.`);
      if (s.scope.mode !== "all" && !s.scope.selectors.length) err(at, "scope_empty", `Choose at least one environment for ${name || at}, or run it everywhere.`);
      if (environments.length && !environments.some((e) => stepRunsIn(s, e))) warn(at, "runs_nowhere", `${name || at} runs in none of this workspace's environments.`);
    }
    if (!Array.isArray(s.roles) || s.roles.some((r) => !/^[a-z0-9][a-z0-9-]{0,39}$/.test(r))) err(at, "roles_invalid", "Target roles are lower-case words with dashes.");
    if (s.windowSize !== undefined) {
      if (!Number.isInteger(s.windowSize) || s.windowSize < 1 || s.windowSize > PROCESS_LIMITS.windowSize) err(at, "window_invalid", `A rolling window is 1–${PROCESS_LIMITS.windowSize} targets.`);
      if (!s.roles.length) err(at, "window_without_roles", `${name || at} rolls across targets, so it needs a target role.`);
    }
    if (s.env !== undefined) {
      const entries = s.env && typeof s.env === "object" ? Object.entries(s.env) : null;
      if (!entries || entries.length > 30 || entries.some(([k, v]) => !/^[A-Z_][A-Z0-9_]{0,63}$/.test(k) || typeof v !== "string" || v.length > 4000)) err(at, "env_invalid", "Environment variables are UPPER_CASE names with text values, at most 30.");
      else if (s.kind !== "script" && entries.length) err(at, "env_not_script", "Only a script step takes environment variables.");
    }
    if (!Array.isArray(s.outputs) || s.outputs.length > PROCESS_LIMITS.outputs || s.outputs.some((o) => !OUTPUT_NAME.test(o))) err(at, "outputs_invalid", `Outputs are names like VERSION or image_tag, at most ${PROCESS_LIMITS.outputs}.`);
    switch (s.kind) {
      case "script":
        if (!s.script || !SHELLS.includes(s.script.shell) || !s.script.body?.trim()) err(at, "script_missing", `${name || at} needs a script.`);
        else if (s.script.body.length > PROCESS_LIMITS.scriptChars) err(at, "script_too_long", `A script is at most ${PROCESS_LIMITS.scriptChars} characters.`);
        break;
      case "manual_intervention":
        if (!s.manual?.instructions?.trim()) err(at, "instructions_missing", `${name || at} needs instructions for the person who answers it.`);
        else if (s.manual.instructions.length > PROCESS_LIMITS.instructionsChars) err(at, "instructions_too_long", `Instructions are at most ${PROCESS_LIMITS.instructionsChars} characters.`);
        if (s.startTrigger === "with_previous") err(at, "manual_parallel", "A manual intervention waits for the steps before it; it can't run in parallel.");
        if (s.roles.length || s.windowSize !== undefined) err(at, "manual_targets", "A manual intervention doesn't run on targets.");
        if (s.outputs.length) err(at, "manual_outputs", "A manual intervention sets the outputs Notes and Answer by itself; don't declare others.");
        break;
      case "health_check": {
        const h = s.healthCheck;
        if (!h) { err(at, "check_missing", `${name || at} needs an address to check.`); break; }
        const url = h.url.replace(REF, "x");
        if (!/^https:\/\/[^\s/?#]+[^\s]*$/.test(url)) err(at, "check_url", "The address must start with https://.");
        if (!Number.isInteger(h.expectStatus) || h.expectStatus < 100 || h.expectStatus > 599) err(at, "check_status", "Expected status is 100–599.");
        if (!Number.isInteger(h.attempts) || h.attempts < 1 || h.attempts > 60) err(at, "check_attempts", "Attempts are 1–60.");
        if (!Number.isInteger(h.intervalSeconds) || h.intervalSeconds < 1 || h.intervalSeconds > 300) err(at, "check_interval", "The wait between attempts is 1–300 seconds.");
        break;
      }
      case "substitute_files":
        for (const m of validateSubstitution(s.files)) err(at, "files_invalid", `${name || at}: ${m}`);
        if (s.outputs.length) err(at, "files_outputs", "A file substitution step doesn't set outputs.");
        break;
      case "verify":
        if (!Number.isInteger(s.verify?.minutes) || (s.verify?.minutes ?? 0) < 5 || (s.verify?.minutes ?? 0) > 120) err(at, "verify_minutes", "Verification watches for 5–120 minutes.");
        if (s.startTrigger === "with_previous") err(at, "verify_parallel", "Verification waits for the steps before it; it can't run in parallel.");
        if (s.roles.length || s.windowSize !== undefined) err(at, "verify_targets", "Verification reads V19 Watch; it doesn't run on targets.");
        if (s.outputs.length) err(at, "verify_outputs", "Verification sets no outputs.");
        break;
      case "wait":
        if (!Number.isInteger(s.waitSeconds) || (s.waitSeconds ?? 0) < 1 || (s.waitSeconds ?? 0) > 3600) err(at, "wait_invalid", "A wait is 1–3600 seconds.");
        break;
    }
  });

  for (const v of validateProcessVariables(def.variables, slugs)) err(null, v.code, v.message);

  // Output references: checked once the steps themselves are sound.
  if (!issues.some((x) => x.level === "error")) {
    const bySlug = new Map(steps.map((s) => [s.slug, s]));
    const stage = stageIndex(steps);
    const named = namesMap(steps);
    for (const reader of steps) {
      const refs = [...stepTexts(reader).flatMap((t) => referencesIn(t, named))];
      if (reader.runWhen === "expression") {
        const parsed = parseExpression(reader.expression ?? "");
        if (parsed.ok) for (const n of parsed.names) {
          const m = /^steps\.([a-z0-9-]+)\.outputs\.(.+)$/.exec(n);
          if (m) refs.push({ kind: "output", step: m[1]!, output: m[2]!, octopus: false, raw: n });
        }
      }
      for (const ref of refs) {
        if (ref.kind === "unknown") { warn(reader.slug, "reference_unknown", `#{${ref.raw}} isn't a V19 name; it will be left as written.`); continue; }
        if (ref.kind !== "output") continue;
        if (ref.octopus) warn(reader.slug, "octopus_syntax", `#{${ref.raw}} is Octopus syntax. V19 reads it, but write #{steps.${bySlug.has(ref.step) ? ref.step : "<step>"}.outputs.${ref.output}} so a rename can't break it.`);
        const producer = bySlug.get(ref.step);
        if (!producer) { err(reader.slug, "output_step_missing", `${reader.name} reads ${ref.output} from "${ref.step}", which isn't a step here.`); continue; }
        if (producer.slug === reader.slug) { err(reader.slug, "output_self", `${reader.name} reads its own output ${ref.output}.`); continue; }
        const ps = stage.get(producer.slug)!, rs = stage.get(reader.slug)!;
        if (ps > rs) { err(reader.slug, "output_later", `${reader.name} reads ${ref.output} from ${producer.name}, which runs after it.`); continue; }
        if (ps === rs) { err(reader.slug, "output_parallel", `${reader.name} runs in parallel with ${producer.name}, so ${producer.name}'s ${ref.output} isn't set yet.`); continue; }
        const declared = producer.kind === "manual_intervention" ? ["Notes", "Answer", "AnsweredBy"] : producer.outputs;
        if (!declared.includes(ref.output)) { err(reader.slug, "output_undeclared", `${producer.name} doesn't declare the output ${ref.output}. Add it to its outputs.`); continue; }
        const gaps = producerGaps(producer, reader, environments);
        if (gaps.length) warn(reader.slug, "output_maybe_missing", `${producer.name} doesn't run in ${gaps.join(", ")}, where ${reader.name} does: ${ref.output} will be empty there.`);
        else if (producer.runWhen !== "success" || !producer.required) warn(reader.slug, "output_maybe_skipped", `${producer.name} can be skipped${producer.runWhen !== "success" ? " by its condition" : " when a deploy is started"}; ${ref.output} may then be empty.`);
      }
    }
  }
  return issues;
}

export const hasErrors = (issues: readonly Issue[]) => issues.some((i) => i.level === "error");

// ---------- the plan for one environment ----------

export interface TargetFacts { id: string; name: string; roles: string[] }

export interface PlannedStep {
  slug: string; name: string; kind: StepKind; required: boolean; onFailure: OnFailure; timeoutMinutes: number;
  condition: string; manual: boolean; parallel: boolean;
  /** Target batches for a step with roles: one batch = targets that run together. Empty when the step runs once. */
  batches: Array<Array<{ id: string; name: string }>>;
  /** A step with roles that no target has. */
  noTargets: boolean;
}

export interface Plan {
  environment: { slug: string; name: string; tier: string };
  stages: PlannedStep[][];
  skipped: Array<{ slug: string; name: string; reason: "environment" | "chosen" }>;
  /** Required steps someone asked to skip: refused. */
  refusedSkips: string[];
  stepCount: number;
  manualCount: number;
}

export function conditionSentence(step: Pick<ProcessStep, "runWhen" | "expression">): string {
  switch (step.runWhen) {
    case "success": return "When everything before it succeeded";
    case "failure": return "Only when something before it failed";
    case "always": return "Always, even after a failure";
    default: return `When ${step.expression ?? ""}`;
  }
}

export function planForEnvironment(def: ProcessDefinition, env: EnvironmentFacts, opts: { skip?: readonly string[]; targets?: readonly TargetFacts[] } = {}): Plan {
  const skip = new Set(opts.skip ?? []);
  const skipped: Plan["skipped"] = [];
  const refusedSkips: string[] = [];
  // Steps keep the stage they have in the full process: removing a stage's first step never merges its
  // parallel siblings into the stage before.
  const original = stageIndex(def.steps);
  const groups = new Map<number, PlannedStep[]>();
  for (const s of def.steps) {
    if (!stepRunsIn(s, env)) { skipped.push({ slug: s.slug, name: s.name, reason: "environment" }); continue; }
    if (skip.has(s.slug)) {
      if (s.required) refusedSkips.push(s.slug);
      else { skipped.push({ slug: s.slug, name: s.name, reason: "chosen" }); continue; }
    }
    const planned: PlannedStep = {
      slug: s.slug, name: s.name, kind: s.kind, required: s.required, onFailure: s.onFailure, timeoutMinutes: s.timeoutMinutes,
      condition: conditionSentence(s), manual: s.kind === "manual_intervention", parallel: false, batches: [], noTargets: false,
    };
    if (s.roles.length && opts.targets) {
      const matching = opts.targets.filter((t) => t.roles.some((r) => s.roles.includes(r)));
      if (!matching.length) planned.noTargets = true;
      const size = s.windowSize ?? Math.max(1, matching.length);
      for (let k = 0; k < matching.length; k += size) planned.batches.push(matching.slice(k, k + size).map((t) => ({ id: t.id, name: t.name })));
    }
    const i = original.get(s.slug)!;
    groups.set(i, [...(groups.get(i) ?? []), planned]);
  }
  const stages = [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([, st]) => { if (st.length > 1) st.forEach((p) => { p.parallel = true; }); return st; });
  const all = stages.flat();
  return { environment: { slug: env.slug, name: env.name, tier: env.tier }, stages, skipped, refusedSkips, stepCount: all.length, manualCount: all.filter((p) => p.manual).length };
}

// ---------- renames ----------

/** Rename a step's slug and rewrite every reference to it. */
export function renameStep(def: ProcessDefinition, from: string, to: string): ProcessDefinition {
  if (from === to) return def;
  const rewrite = (text: string) => text
    .replace(new RegExp(`#\\{\\s*steps\\.${from.replace(/[-]/g, "\\-")}\\.outputs\\.`, "g"), `#{steps.${to}.outputs.`)
    .replace(new RegExp(`(^|[^A-Za-z0-9_.-])steps\\.${from.replace(/[-]/g, "\\-")}\\.outputs\\.`, "g"), `$1steps.${to}.outputs.`);
  return {
    ...(def.variables ? { variables: def.variables.map((v) => ({ ...v, value: rewrite(v.value), scope: { ...v.scope, steps: v.scope.steps.map((x) => (x === from ? to : x)) } })) } : {}),
    steps: def.steps.map((s) => ({
      ...s,
      slug: s.slug === from ? to : s.slug,
      ...(s.script ? { script: { ...s.script, body: rewrite(s.script.body) } } : {}),
      ...(s.healthCheck ? { healthCheck: { ...s.healthCheck, url: rewrite(s.healthCheck.url) } } : {}),
      ...(s.manual ? { manual: { ...s.manual, instructions: rewrite(s.manual.instructions) } } : {}),
      ...(s.expression !== undefined ? { expression: rewrite(s.expression) } : {}),
      ...(s.env ? { env: Object.fromEntries(Object.entries(s.env).map(([k, v]) => [k, rewrite(v)])) } : {}),
    })),
  };
}

// ---------- digest ----------

/** Stable JSON: keys sorted, so the same process always hashes the same. Hash it with sha256 on the server. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).filter((k) => obj[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

// ---------- what a new version changes ----------

export interface StepChange { slug: string; name: string; change: "added" | "removed" | "changed" | "moved"; fields: string[] }

const COMPARED: Array<keyof ProcessStep> = ["slug", "name", "kind", "startTrigger", "runWhen", "expression", "scope", "required", "onFailure", "timeoutMinutes", "roles", "windowSize", "outputs", "script", "manual", "healthCheck", "waitSeconds", "files", "verify", "env", "template"];

export function diffProcess(before: ProcessDefinition, after: ProcessDefinition): StepChange[] {
  const out: StepChange[] = [];
  const beforeById = new Map(before.steps.map((s, i) => [s.id, { s, i }]));
  const afterIds = new Set(after.steps.map((s) => s.id));
  const keptBefore = before.steps.filter((s) => afterIds.has(s.id)).map((s) => s.id);
  const keptAfter = after.steps.filter((s) => beforeById.has(s.id)).map((s) => s.id);
  after.steps.forEach((s) => {
    const prev = beforeById.get(s.id);
    if (!prev) { out.push({ slug: s.slug, name: s.name, change: "added", fields: [] }); return; }
    const fields = COMPARED.filter((f) => canonicalJson(prev.s[f]) !== canonicalJson(s[f])).map(String);
    if (fields.length) out.push({ slug: s.slug, name: s.name, change: "changed", fields });
    else if (keptBefore.indexOf(s.id) !== keptAfter.indexOf(s.id)) out.push({ slug: s.slug, name: s.name, change: "moved", fields: [] });
  });
  before.steps.forEach((s) => { if (!afterIds.has(s.id)) out.push({ slug: s.slug, name: s.name, change: "removed", fields: [] }); });
  return out;
}

export interface EnvironmentImpact {
  environment: { id: string; slug: string; name: string; tier: string };
  changed: boolean;
  /** Plain sentences of what gets riskier here, e.g. a manual intervention no longer runs. */
  concerns: string[];
}

function planDigest(def: ProcessDefinition, env: EnvironmentFacts): string {
  const steps = def.steps.filter((s) => stepRunsIn(s, env));
  return canonicalJson({ stages: stagesOf(steps).map((st) => st.map((s) => ({ ...s, scope: undefined }))), variables: variablesTouching(def.variables, env) });
}

/** For every environment: does its plan change, and what gets less safe there. */
export function changeImpact(before: ProcessDefinition, after: ProcessDefinition, environments: readonly EnvironmentFacts[]): EnvironmentImpact[] {
  return environments.map((env) => {
    const changed = planDigest(before, env) !== planDigest(after, env);
    const concerns: string[] = [];
    if (changed) {
      const b = before.steps.filter((s) => stepRunsIn(s, env));
      const a = after.steps.filter((s) => stepRunsIn(s, env));
      const aById = new Map(a.map((s) => [s.id, s]));
      const bManual = b.filter((s) => s.kind === "manual_intervention").length;
      const aManual = a.filter((s) => s.kind === "manual_intervention").length;
      if (aManual < bManual) concerns.push(`${bManual - aManual} manual intervention${bManual - aManual === 1 ? "" : "s"} no longer ${bManual - aManual === 1 ? "runs" : "run"} here`);
      for (const s of b) {
        const n = aById.get(s.id);
        if (!n) { if (s.required) concerns.push(`Required step ${s.name} is removed`); else if (s.kind === "health_check") concerns.push(`Health check ${s.name} is removed`); else if (s.kind === "verify") concerns.push(`Verification ${s.name} is removed`); continue; }
        if (s.required && !n.required) concerns.push(`${s.name} is no longer required, so a deploy can skip it`);
        if (s.onFailure !== "continue" && n.onFailure === "continue") concerns.push(`A failure in ${n.name} is now ignored`);
        if (s.manual && n.manual && !s.manual.allowDeployer && n.manual.allowDeployer) concerns.push(`The person who starts a deploy may now answer ${n.name} themselves`);
        if (s.script && n.script && s.script.body !== n.script.body) concerns.push(`The script of ${n.name} changes`);
      }
      const touched = new Set(variablesTouching(after.variables, env).concat(variablesTouching(before.variables, env)).map((v) => v.name));
      for (const d of diffProcessVariables(variablesTouching(before.variables, env), variablesTouching(after.variables, env))) {
        if (touched.has(d.name)) concerns.push(`Variable ${d.name} is ${d.change} here`);
      }
      const bIds = new Set(b.map((s) => s.id));
      for (const s of a) if (!bIds.has(s.id) && (s.kind === "script")) concerns.push(`New script ${s.name} runs here`);
    }
    return { environment: { id: env.id, slug: env.slug, name: env.name, tier: env.tier }, changed, concerns };
  });
}

/**
 * Which environments must approve a new version: every production-tier environment whose plan changes.
 * Other environments take the change at once (it is audited either way).
 */
export function environmentsToApprove(impact: readonly EnvironmentImpact[]): EnvironmentImpact[] {
  return impact.filter((i) => i.changed && i.environment.tier === "prod");
}

// ---------- new steps ----------

export function newStepId(random: () => string): string { return `stp_${random().replace(/[^A-Za-z0-9]/g, "").slice(0, 16).padEnd(8, "0")}`; }

export function slugFromName(name: string, taken: ReadonlySet<string>): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "step";
  let slug = base, n = 2;
  while (taken.has(slug)) slug = `${base}-${n++}`;
  return slug;
}

export function blankStep(kind: StepKind, id: string, slug: string, name: string): ProcessStep {
  const base: ProcessStep = { id, slug, name, kind, startTrigger: "after_previous", runWhen: "success", scope: { mode: "all", selectors: [] }, required: kind === "manual_intervention", onFailure: "stop", timeoutMinutes: kind === "manual_intervention" ? 240 : 30, roles: [], outputs: [] };
  if (kind === "script") base.script = { shell: "bash", body: "" };
  if (kind === "manual_intervention") base.manual = { instructions: "", responsibleGroupId: null, allowDeployer: false };
  if (kind === "health_check") base.healthCheck = { url: "https://", expectStatus: 200, attempts: 10, intervalSeconds: 10 };
  if (kind === "wait") base.waitSeconds = 60;
  if (kind === "verify") { base.verify = { minutes: 15 }; base.required = true; }
  if (kind === "substitute_files") { base.files = { paths: [], format: "tokens", strict: true, secrets: [] }; base.required = true; }
  return base;
}

// ---------- reading stored JSON ----------

/** Read a stored or posted definition; anything malformed is dropped to a shape validateProcess will refuse. */
export function readDefinition(raw: unknown): ProcessDefinition {
  const steps = (raw && typeof raw === "object" && Array.isArray((raw as { steps?: unknown }).steps)) ? (raw as { steps: unknown[] }).steps : [];
  const variables = raw && typeof raw === "object" && Array.isArray((raw as { variables?: unknown }).variables) ? (raw as { variables: ProcessVariable[] }).variables : undefined;
  return { ...(variables ? { variables: variables.filter((v) => !!v && typeof v === "object").map((v) => ({ ...v, scope: { selectors: Array.isArray(v.scope?.selectors) ? v.scope.selectors : [], steps: Array.isArray(v.scope?.steps) ? v.scope.steps : [] } })) } : {}), steps: steps.filter((s): s is ProcessStep => !!s && typeof s === "object").map((s) => ({ ...s, roles: Array.isArray(s.roles) ? s.roles : [], outputs: Array.isArray(s.outputs) ? s.outputs : [], scope: s.scope && typeof s.scope === "object" ? { mode: s.scope.mode, selectors: Array.isArray(s.scope.selectors) ? s.scope.selectors : [] } : { mode: "all", selectors: [] } })) };
}
