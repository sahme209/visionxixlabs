/**
 * Deploy processes → V19 Runner jobs. Pure: no runtime imports.
 *
 * A process version's plan for one environment becomes one or more runner pipelines ("segments"). A manual
 * intervention ends a segment: the runner job stops there and a person decides before the next one starts.
 * Anything the runner can't do faithfully yet is a named problem, never a quiet approximation: a plan with
 * problems doesn't compile and nothing runs.
 */
import { CI_DEFAULT_IMAGE, CI_MAX_RUN_CHARS, CI_MAX_STEPS, CI_MAX_TIMEOUT_MINUTES, type CiPipeline } from "@/lib/ci/ciKernel";
import { SUBSTITUTION_JS } from "./fileSubstitution";
import { resolveProcessVariables } from "./processVariables";
import { planForEnvironment, referencesIn, stagesOf, stepRunsIn, type EnvironmentFacts, type Plan, type ProcessDefinition, type ProcessStep, type Reference } from "./processKernel";

export interface CompileContext {
  /** The release's version label (`#{v19.release}`); validated by the release kernel. */
  releaseVersion: string;
  /** Steps someone chose to skip (required ones are refused by the plan). */
  skip?: readonly string[];
  image?: string;
  /** Names of the environment's own resolved variables (workspace, sets, environment). Undefined = not known. */
  knownVariables?: readonly string[];
}

export type CompileProblemCode =
  | "pwsh_needs_windows" | "roles_need_targets" | "runs_after_failure" | "condition_not_supported" | "ask_on_failure"
  | "manual_in_parallel" | "step_too_long" | "timeout_too_long" | "too_many_steps" | "reference_not_available"
  | "output_across_pause" | "variable_name" | "secret_name" | "required_skip" | "empty_plan"
  | "variable_conflict" | "variable_missing" | "variables_not_known";

export interface CompileProblem { stepSlug: string | null; code: CompileProblemCode; message: string }

export interface Pause {
  slug: string; name: string; instructions: string; responsibleGroupId: string | null; allowDeployer: boolean;
  /** Set for a verify step: V19 Watch must stay healthy this long; nobody answers it unless Watch can't say. */
  verifyMinutes?: number;
}

export interface Segment {
  /** Steps in this runner job, in the order they run. */
  stepSlugs: string[];
  pipeline: CiPipeline;
  /** The manual intervention that follows this job, if any. */
  pauseAfter: Pause | null;
}

export interface Compiled {
  plan: Plan;
  ok: boolean;
  segments: Segment[];
  problems: CompileProblem[];
  /** Plain-words notes that don't stop the run (parallel steps that run one after another, …). */
  notes: string[];
}

const ENV_KEY = /^[A-Z][A-Z0-9_]{0,63}$/;
const SECRET_NAME = /^[a-z0-9][a-z0-9._-]{0,62}$/;

/** Same mapping the runner uses to put a V19 secret in the environment. */
export function secretEnvName(name: string): string {
  const key = name.toUpperCase().replace(/[^A-Z0-9_]/g, "_");
  return /^[0-9]/.test(key) ? `_${key}` : key;
}

const outVar = (slug: string, name: string) => `V19_OUT_${slug.replace(/-/g, "_")}_${name}`;

/** Escape for the inside of a double-quoted POSIX shell string. `#`, `{` and `}` are left so references survive. */
export function dq(value: string): string {
  return value.replace(/[\\"`$]/g, (c) => `\\${c}`);
}

interface RefContext { env: EnvironmentFacts; ctx: CompileContext; readable: ReadonlySet<string>; secrets: Set<string>; /** Process variables in scope for this step, by name. */ stepVars: ReadonlyMap<string, string> }

/** Replace each reference in `text` with its shell form, or report why it can't run on the runner. */
function rewrite(text: string, step: ProcessStep, rc: RefContext, problems: CompileProblem[], consumed: Set<string>): string {
  return text.replace(/#\{\s*([^}]+?)\s*\}/g, (whole, inner: string) => {
    const [ref] = referencesIn(`#{${inner}}`) as [Reference];
    switch (ref.kind) {
      case "output": {
        const key = `${ref.step}.${ref.output}`;
        if (!rc.readable.has(key)) {
          problems.push({ stepSlug: step.slug, code: "output_across_pause", message: `${step.name} reads ${ref.step}'s ${ref.output}, which isn't set earlier in the same runner job (it runs before a manual intervention, or isn't in this environment's plan).` });
          return whole;
        }
        consumed.add(key);
        return `\${${outVar(ref.step, ref.output)}}`;
      }
      case "var":
        if (!ENV_KEY.test(ref.name)) {
          problems.push({ stepSlug: step.slug, code: "variable_name", message: `${step.name} reads the variable ${ref.name}; on the V19 Runner variables arrive as environment variables, so the name must be like DATABASE_URL.` });
          return whole;
        }
        if (rc.ctx.knownVariables && !rc.stepVars.has(ref.name) && !rc.ctx.knownVariables.includes(ref.name)) {
          problems.push({ stepSlug: step.slug, code: "variable_missing", message: `${step.name} reads the variable ${ref.name}, which has no value in ${rc.env.name}: set it on the process or in the environment's variables.` });
          return whole;
        }
        return `\${${ref.name}}`;
      case "secret": {
        const name = ref.name.toLowerCase();
        if (!SECRET_NAME.test(name)) {
          problems.push({ stepSlug: step.slug, code: "secret_name", message: `${step.name} reads the secret ${ref.name}, which isn't a V19 Secrets name.` });
          return whole;
        }
        rc.secrets.add(name);
        return `\${${secretEnvName(name)}}`;
      }
      case "v19":
        switch (ref.name) {
          case "environment": return "${V19_ENVIRONMENT}";
          case "commit": return "${V19_COMMIT}";
          case "repository": return "${V19_REPOSITORY}";
          case "execution": return "${V19_EXECUTION}";
          case "environment_tier": return rc.env.tier.replace(/[^A-Za-z0-9._-]/g, "");
          case "release": return rc.ctx.releaseVersion.replace(/[^A-Za-z0-9._+-]/g, "");
          default:
            problems.push({ stepSlug: step.slug, code: "reference_not_available", message: `${step.name} reads #{v19.${ref.name}}, which the V19 Runner doesn't provide yet.` });
            return whole;
        }
      default:
        problems.push({ stepSlug: step.slug, code: "reference_not_available", message: `${step.name} has ${whole}, which V19 can't read.` });
        return whole;
    }
  });
}

const HEALTH_JS = [
  "const u=process.env.V19_HC_URL,e=Number(process.env.V19_HC_EXPECT),n=Number(process.env.V19_HC_ATTEMPTS),w=Number(process.env.V19_HC_INTERVAL)*1000;",
  "(async()=>{let last='no answer';for(let i=1;i<=n;i++){try{const r=await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(10000)});",
  "if(r.status===e){console.log('V19 health check: '+u+' answered '+r.status+' on attempt '+i);process.exit(0)}last='status '+r.status}catch(x){last=String(x&&x.message||x)}",
  "if(i<n)await new Promise(s=>setTimeout(s,w))}console.log('V19 health check failed: '+u+' ('+last+'), expected '+e+' after '+n+' attempts');process.exit(1)})()",
].join("");

/** Write a node program to a file with a quoted here-document (nothing in it is expanded by the shell), then run it. */
function nodeProgram(file: string, program: string, envAssignments: string): string {
  return `mkdir -p "$HOME/.v19"\ncat > "$HOME/.v19/${file}" <<'V19_PROGRAM_END'\n${program}\nV19_PROGRAM_END\n${envAssignments} node "$HOME/.v19/${file}"`;
}

/** The runner step that writes the substitution program, run just before the substitution step itself. */
export function substitutionPrepare(stepName: string): { name: string; run: string; timeoutMinutes: number } {
  return { name: `${stepName.slice(0, 68)} (prepare)`, run: `mkdir -p "$HOME/.v19"\ncat > "$HOME/.v19/substitute.js" <<'V19_PROGRAM_END'\n${SUBSTITUTION_JS.replace(/^\s+/gm, "")}\nV19_PROGRAM_END`, timeoutMinutes: 1 };
}

/** The shell text the runner evals for one step (before references are rewritten). */
function stepBody(step: ProcessStep, sub?: { names: readonly string[]; secrets: ReadonlyArray<readonly [string, string]> }): string {
  if (step.kind === "wait") return `echo "V19: waiting ${step.waitSeconds ?? 0} seconds"\nsleep ${Math.max(0, Math.floor(step.waitSeconds ?? 0))}`;
  if (step.kind === "health_check" && step.healthCheck) {
    const h = step.healthCheck;
    return nodeProgram("health.js", HEALTH_JS, `V19_HC_URL="${dq(h.url)}" V19_HC_EXPECT=${h.expectStatus} V19_HC_ATTEMPTS=${h.attempts} V19_HC_INTERVAL=${h.intervalSeconds}`);
  }
  if (step.kind === "substitute_files" && step.files) {
    const f = step.files;
    const paths = f.paths.map((p) => p.replace(/[^A-Za-z0-9._\-/*]/g, "")).join("\n");
    const names = (sub?.names ?? []).filter((n) => ENV_KEY.test(n)).join(" ");
    const secrets = (sub?.secrets ?? []).map(([n, e]) => `${n}=${e}`).join(" ");
    // The program itself is written by a "prepare" runner step just before (it's too long to share a step's 4,000 characters).
    return `V19_SUB_PATHS="${paths}" V19_SUB_FORMAT=${f.format} V19_SUB_STRICT=${f.strict ? 1 : 0} V19_SUB_NAMES="${names}" V19_SUB_SECRETS="${secrets}" node "$HOME/.v19/substitute.js"`;
  }
  return step.script?.body ?? "";
}

/** Compile one step to the text the runner runs. Producers whose outputs a later step reads save them for it. */
function compileStep(step: ProcessStep, rc: RefContext, problems: CompileProblem[], consumed: Set<string>, saveOutputs: readonly string[]): string {
  const lines: string[] = [];
  const env = Object.entries(step.env ?? {}).sort(([a], [b]) => a.localeCompare(b));
  let sub: { names: string[]; secrets: Array<[string, string]> } | undefined;
  if (step.kind === "substitute_files" && step.files) {
    if (!rc.ctx.knownVariables) problems.push({ stepSlug: step.slug, code: "variables_not_known", message: `${step.name} fills files from ${rc.env.name}'s variables, which V19 couldn't read just now.` });
    const secretPairs = step.files.secrets.map((n) => n.toLowerCase()).map((n) => { rc.secrets.add(n); return [n, secretEnvName(n)] as [string, string]; });
    sub = { names: [...new Set([...rc.stepVars.keys(), ...(rc.ctx.knownVariables ?? [])])].sort(), secrets: secretPairs };
  }
  // A substitution body is a fixed program: its #{…} tokens are for the files, not for this compile.
  const rawBody = stepBody(step, sub);
  // Rewrite the body first, so the outputs it reads are known for the lines that load them.
  const body = step.kind === "substitute_files" ? rawBody : rewrite(rawBody, step, rc, problems, consumed);
  // Process variables in scope for this step win over the workspace's: they're exported in the step itself.
  const varLines = [...rc.stepVars.entries()].map(([k, v]) => `export ${k}="${rewrite(dq(v), step, rc, problems, consumed)}"`);
  const envLines = env.map(([k, v]) => `export ${k}="${rewrite(dq(v), step, rc, problems, consumed)}"`);
  const reads = [...consumed].filter((key) => (rawBody + [...rc.stepVars.values(), ...Object.values(step.env ?? {})].join("\n")).includes(key.split(".")[1]!));
  for (const key of [...new Set(reads)].sort()) {
    const [slug, name] = key.split(".") as [string, string];
    lines.push(`${outVar(slug, name)}="$(cat "$HOME/.v19/out/${slug}/${name}" 2>/dev/null)"`);
  }
  lines.push(...varLines, ...envLines);
  const wrapped = step.onFailure === "continue"
    ? `(\n${body}\n) || echo "V19: ${dq(step.name)} failed; the process continues because this step is set to continue on failure"`
    : `(\n${body}\n)`;
  if (!saveOutputs.length) {
    lines.push(wrapped);
  } else {
    const names = ` ${saveOutputs.join(" ")} `;
    lines.push(
      `mkdir -p "$HOME/.v19/out/${step.slug}"`,
      `{ ${wrapped} 2>&1; echo $? > "$HOME/.v19/rc"; } | tee "$HOME/.v19/log"`,
      `while IFS= read -r v19l; do v19l=\${v19l%"$(printf '\\r')"}; case "$v19l" in "##v19[set-output name="*) v19n=\${v19l#*name=}; v19n=\${v19n%%]*}; case "${names}" in *" $v19n "*) printf '%s' "\${v19l#*]}" > "$HOME/.v19/out/${step.slug}/$v19n";; esac;; esac; done < "$HOME/.v19/log"`,
      `exit "$(cat "$HOME/.v19/rc")"`,
    );
  }
  return lines.join("\n");
}

/** Problems a step has on the runner regardless of where it sits. */
function stepProblems(step: ProcessStep): CompileProblem[] {
  const out: CompileProblem[] = [];
  const p = (code: CompileProblemCode, message: string) => out.push({ stepSlug: step.slug, code, message });
  if (step.kind === "script" && step.script?.shell === "pwsh") p("pwsh_needs_windows", `${step.name} is a PowerShell step; it needs a Windows target, which the V19 Runner doesn't offer yet.`);
  if (step.roles.length) p("roles_need_targets", `${step.name} runs on target roles (${step.roles.join(", ")}); deploy targets come in a later round, so for now a step runs once on the environment's runner.`);
  if (step.runWhen === "failure" || step.runWhen === "always") p("runs_after_failure", `${step.name} runs ${step.runWhen === "always" ? "even after a failure" : "only after a failure"}; the V19 Runner stops at the first failed step, so it would never run there.`);
  if (step.runWhen === "expression") p("condition_not_supported", `${step.name} runs on a condition (${step.expression ?? ""}); conditions aren't evaluated on the V19 Runner yet.`);
  if (step.onFailure === "ask" && step.kind !== "manual_intervention" && step.kind !== "verify") p("ask_on_failure", `${step.name} asks someone when it fails; on the V19 Runner a failed step ends the run. Set it to stop or continue.`);
  if (step.kind !== "manual_intervention" && step.kind !== "verify" && step.timeoutMinutes > CI_MAX_TIMEOUT_MINUTES) p("timeout_too_long", `${step.name} may take ${step.timeoutMinutes} minutes; a V19 Runner step is limited to ${CI_MAX_TIMEOUT_MINUTES}.`);
  return out;
}

export function compileForEnvironment(def: ProcessDefinition, env: EnvironmentFacts, ctx: CompileContext): Compiled {
  const plan = planForEnvironment(def, env, { skip: ctx.skip });
  const problems: CompileProblem[] = [];
  const notes: string[] = [];
  for (const slug of plan.refusedSkips) problems.push({ stepSlug: slug, code: "required_skip", message: `${slug} is required in every deploy and can't be skipped.` });
  const planned = new Set(plan.stages.flat().map((s) => s.slug));
  const skip = new Set(ctx.skip ?? []);
  const steps = def.steps.filter((s) => planned.has(s.slug) && !(skip.has(s.slug) && !s.required) && stepRunsIn(s, env));
  if (!steps.length) problems.push({ stepSlug: null, code: "empty_plan", message: `Nothing in this process runs in ${env.name}.` });

  for (const stage of stagesOf(steps)) {
    if (stage.length > 1) {
      if (stage.some((s) => s.kind === "manual_intervention")) {
        for (const s of stage.filter((x) => x.kind === "manual_intervention")) problems.push({ stepSlug: s.slug, code: "manual_in_parallel", message: `${s.name} is a manual intervention that starts with other steps; a person can only decide between steps.` });
      } else {
        notes.push(`${stage.map((s) => s.name).join(", ")} start together in the process; on one V19 Runner they run one after another, in this order.`);
      }
    }
  }
  for (const s of steps) problems.push(...stepProblems(s));

  // Split into runner jobs at each manual intervention.
  const groups: Array<{ steps: ProcessStep[]; pause: ProcessStep | null }> = [{ steps: [], pause: null }];
  for (const s of steps) {
    if (s.kind === "manual_intervention" || s.kind === "verify") { groups[groups.length - 1]!.pause = s; groups.push({ steps: [], pause: null }); }
    else groups[groups.length - 1]!.steps.push(s);
  }
  if (groups.length > 1 && !groups[groups.length - 1]!.steps.length && !groups[groups.length - 1]!.pause) groups.pop();

  const secrets = new Set<string>();
  const segments: Segment[] = [];
  for (const [gi, g] of groups.entries()) {
    const runnerSteps = g.steps.length + g.steps.filter((s) => s.kind === "substitute_files").length;
    if (runnerSteps > CI_MAX_STEPS) problems.push({ stepSlug: null, code: "too_many_steps", message: `${runnerSteps} runner steps run in one go (a file substitution takes two)${groups.length > 1 ? ` (part ${gi + 1})` : ""}; a V19 Runner job takes at most ${CI_MAX_STEPS}.` });
    // Which outputs each later step in the same job reads, so their producers save them.
    const readsByProducer = new Map<string, Set<string>>();
    const seen = new Set<string>();
    const readable = new Set<string>();
    for (const s of g.steps) {
      const texts = [s.kind === "substitute_files" ? "" : stepBody(s), ...Object.values(s.env ?? {}), ...resolveProcessVariables(def.variables, env, s.slug).resolved.map((v) => v.value)];
      for (const t of texts) for (const r of referencesIn(t)) {
        if (r.kind === "output" && seen.has(r.step)) {
          const set = readsByProducer.get(r.step) ?? new Set<string>();
          set.add(r.output);
          readsByProducer.set(r.step, set);
        }
      }
      seen.add(s.slug);
    }
    const ciSteps = g.steps.flatMap((s) => {
      const vars = resolveProcessVariables(def.variables, env, s.slug);
      for (const c of vars.conflicts) problems.push({ stepSlug: s.slug, code: "variable_conflict", message: c.message });
      const rc: RefContext = { env, ctx, readable, secrets, stepVars: new Map(vars.resolved.map((v) => [v.name, v.value])) };
      const consumed = new Set<string>();
      const run = compileStep(s, rc, problems, consumed, [...(readsByProducer.get(s.slug) ?? [])].filter((o) => s.outputs.includes(o)).sort());
      for (const o of s.outputs) readable.add(`${s.slug}.${o}`);
      if (run.length > CI_MAX_RUN_CHARS) problems.push({ stepSlug: s.slug, code: "step_too_long", message: `${s.name} compiles to ${run.length.toLocaleString("en-US")} characters; a V19 Runner step takes at most ${CI_MAX_RUN_CHARS.toLocaleString("en-US")}.` });
      const own = { name: s.name.slice(0, 80), run, timeoutMinutes: Math.min(CI_MAX_TIMEOUT_MINUTES, Math.max(1, s.timeoutMinutes)) };
      return s.kind === "substitute_files" ? [substitutionPrepare(s.name), own] : [own];
    });
    const total = ciSteps.reduce((n, s) => n + s.timeoutMinutes, 0);
    if (total > CI_MAX_TIMEOUT_MINUTES) notes.push(`${groups.length > 1 ? `Part ${gi + 1}` : "The run"} is limited to ${CI_MAX_TIMEOUT_MINUTES} minutes on the V19 Runner, though its steps allow ${total}.`);
    const pause: Pause | null = g.pause?.manual ? { slug: g.pause.slug, name: g.pause.name, instructions: g.pause.manual.instructions, responsibleGroupId: g.pause.manual.responsibleGroupId, allowDeployer: g.pause.manual.allowDeployer }
      : g.pause?.kind === "verify" && g.pause.verify ? { slug: g.pause.slug, name: g.pause.name, instructions: verifyInstructions(g.pause.verify.minutes), responsibleGroupId: null, allowDeployer: false, verifyMinutes: g.pause.verify.minutes }
      : null;
    if (!ciSteps.length && !pause) continue;
    segments.push({
      stepSlugs: g.steps.map((s) => s.slug),
      pipeline: { image: ctx.image ?? CI_DEFAULT_IMAGE, timeoutMinutes: Math.min(CI_MAX_TIMEOUT_MINUTES, Math.max(1, total)), env: {}, packages: [], steps: ciSteps },
      pauseAfter: pause,
    });
  }
  const secretList = [...secrets].sort();
  if (secretList.length) for (const seg of segments) seg.pipeline.secrets = secretList;
  return { plan, ok: problems.length === 0 && segments.some((s) => s.pipeline.steps.length > 0), segments, problems, notes };
}

/** One line for the plan screen: what will run, in how many runner jobs, with how many pauses. */
export function compiledSentence(c: Compiled): string {
  if (!c.ok) return c.problems.length === 1 ? "1 thing has to change before this can run on the V19 Runner." : `${c.problems.length} things have to change before this can run on the V19 Runner.`;
  const steps = c.segments.reduce((n, s) => n + s.stepSlugs.length, 0);
  const pauses = c.segments.filter((s) => s.pauseAfter && !s.pauseAfter.verifyMinutes).length;
  const checks = c.segments.filter((s) => s.pauseAfter?.verifyMinutes).length;
  const extra = [pauses ? `${pauses} pause${pauses === 1 ? "" : "s"} for a person to decide` : "", checks ? `${checks} V19 Watch verification${checks === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  return `${steps} step${steps === 1 ? "" : "s"} on the V19 Runner${extra ? `, with ${extra}` : ""}.`;
}

/** What a verify step does, in the words shown on the plan and the run. */
export function verifyInstructions(minutes: number): string {
  return `V19 Watch must say this release is healthy for ${minutes} minutes before the next step. Failing stops the release; if Watch can't say, a person decides.`;
}
