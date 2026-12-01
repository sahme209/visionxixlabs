/**
 * Importers from Harness and Octopus Deploy (owner-approved 2026-11-29). Pure: parse only.
 *
 * Each importer turns a pipeline or deployment-process export into an ImportPlan: the
 * environments V19 should create (with a tier inferred from the name), which ones the
 * source gated behind an approval, the deployment steps it found mapped to the closest
 * V19 starting point, and anything it could not map. Nothing is created here.
 * A workspace's first import also starts 6 months without production service charges.
 */
import { parse as parseYaml } from "yaml";
import { SERVICE_PRICING } from "@/lib/billing/servicePricing";

export type ImportSource = "harness" | "octopus" | "github_actions" | "gitlab_ci" | "jenkins";
export const IMPORT_SOURCES: readonly ImportSource[] = ["harness", "octopus", "github_actions", "gitlab_ci", "jenkins"];
export type V19Tier = "dev" | "test" | "qa" | "uat" | "stage" | "preprod" | "prod";

export interface ImportEnvironment { slug: string; name: string; tier: V19Tier; requiresApproval: boolean; /** Approvers the source asked for (1 to 5 in V19). */ approvalsRequired?: number }
export interface ImportStep { name: string; sourceType: string; v19: "kubernetes" | "aws_ecs" | "serverless" | "script" | "approval" | "manual"; environments: string[] }
export interface ImportPlan {
  source: ImportSource;
  name: string;
  environments: ImportEnvironment[];
  steps: ImportStep[];
  unsupported: string[];
}

export const IMPORT_GRACE_MONTHS = 6;
export const MAX_IMPORT_BYTES = 512 * 1024;

export function tierForName(name: string): V19Tier {
  // "ProductionEast" and "ProdEU" are production: split CamelCase words before matching.
  const n = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase();
  if (/(^|[^a-z])(pre[- ]?prod|pre[- ]?production)([^a-z]|$)/.test(n)) return "preprod";
  if (/(^|[^a-z])(prod|production|prd|live)([^a-z]|$)/.test(n)) return "prod";
  if (/stag/.test(n)) return "stage";
  if (/(^|[^a-z])uat([^a-z]|$)/.test(n)) return "uat";
  if (/(^|[^a-z])qa([^a-z]|$)/.test(n)) return "qa";
  if (/test/.test(n)) return "test";
  return "dev";
}

export function slugFor(name: string): string {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/g, "");
  return s || "env";
}

function v19ForType(type: string): ImportStep["v19"] {
  const t = type.toLowerCase();
  if (/approval|manual/.test(t)) return "approval";
  if (/k8s|kubernetes|helm|kustomize/.test(t)) return "kubernetes";
  if (/ecs/.test(t)) return "aws_ecs";
  if (/lambda|serverless|function/.test(t)) return "serverless";
  if (/shell|script|powershell|bash|run/.test(t)) return "script";
  return "manual";
}

class EnvBook {
  private readonly byName = new Map<string, ImportEnvironment>();
  /** Names that collapse to the same slug ("Production US" and "Production-US") are one environment, reported once. */
  readonly merged: string[] = [];
  add(name: string): ImportEnvironment {
    const key = name.trim();
    const slug = slugFor(key);
    let env = this.byName.get(slug);
    if (!env) {
      env = { slug, name: key.slice(0, 80), tier: tierForName(key), requiresApproval: false };
      this.byName.set(slug, env);
    } else if (env.name.toLowerCase() !== key.slice(0, 80).toLowerCase() && !this.merged.includes(`${env.name} / ${key}`)) {
      this.merged.push(`${env.name} / ${key}`);
    }
    return env;
  }
  /** The live entries, so marking one marks the plan. */
  all(): ImportEnvironment[] { return [...this.byName.values()]; }
  list(): ImportEnvironment[] {
    const seen = new Set<string>();
    return [...this.byName.values()].map((e) => {
      let slug = e.slug, i = 2;
      while (seen.has(slug)) slug = `${e.slug.slice(0, 29)}-${i++}`;
      seen.add(slug);
      return { ...e, slug };
    });
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

function tooLarge(text: string) {
  if (typeof text !== "string" || !text.trim()) throw new Error("import_empty");
  if (Buffer.byteLength(text) > MAX_IMPORT_BYTES) throw new Error("import_too_large");
}

/** Harness NextGen pipeline YAML (pipeline.stages[], including parallel groups). */
export function planFromHarnessPipeline(text: string): ImportPlan {
  tooLarge(text);
  let doc: unknown;
  try { doc = parseYaml(text, { maxAliasCount: 50 }); } catch { throw new Error("import_unreadable"); }
  const pipeline = obj(obj(doc)?.pipeline);
  if (!pipeline) throw new Error("import_unreadable");
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [];
  // Harness runs `stages` in order; an entry is one stage or a `parallel` group. An Approval stage
  // holds the whole rest of the pipeline, so every LATER deployment stage needs that approval in
  // V19 (each V19 environment is deployed on its own). Nothing after it clears the requirement.
  const entries: Record<string, unknown>[][] = [];
  for (const item of arr(pipeline.stages)) {
    const o = obj(item);
    const group: Record<string, unknown>[] = [];
    if (o?.stage) group.push(obj(o.stage)!);
    for (const p of arr(o?.parallel)) { const st = obj(obj(p)?.stage); if (st) group.push(st); }
    if (group.length) entries.push(group);
  }
  let pendingApprovers = 0;
  const approverCount = (step: Record<string, unknown>) => {
    const min = Number(obj(obj(step.spec)?.approvers)?.minimumCount);
    return Number.isFinite(min) && min >= 1 ? Math.floor(min) : 1;
  };
  if (arr(pipeline.variables).length) unsupported.push(`Pipeline variables (${arr(pipeline.variables).length}): add them as V19 environment variables; secrets go in your secret manager`);
  /** Steps in execution order, with step groups and parallel blocks flattened in place. */
  const flatten = (nodes: unknown[]): Record<string, unknown>[] => nodes.flatMap((n) => {
    const node = obj(n);
    if (!node) return [];
    const group = obj(node.stepGroup);
    if (group) return flatten(arr(group.steps));
    if (arr(node.parallel).length) return flatten(arr(node.parallel));
    const step = obj(node.step);
    return step ? [step] : [];
  });
  for (const group of entries) {
    let approvalHere = 0;
    for (const stage of group) {
      const type = str(stage.type) ?? "Unknown", name = str(stage.name) ?? type;
      const spec = obj(stage.spec) ?? {};
      if (/approval/i.test(type)) {
        // Approvers asked for: Harness minimumCount on any approval step in this stage (V19 supports 1 or 2).
        let count = 1;
        for (const step of flatten(arr(obj(spec.execution)?.steps))) {
          const stepType = str(step.type) ?? "";
          const approvers = obj(obj(step.spec)?.approvers);
          count = Math.max(count, approverCount(step));
          const userGroups = arr(approvers?.userGroups).map(str).filter((x): x is string => !!x);
          if (userGroups.length) unsupported.push(`${name}: approvals from ${userGroups.join(", ")}. Create matching approver groups under Governance and choose them for these environments`);
          if (approvers?.disallowPipelineExecutor === true) unsupported.push(`${name}: the person who ran the pipeline can't approve (V19 never lets the requester approve)`);
          if (/jira|servicenow/i.test(stepType)) unsupported.push(`${str(step.name) ?? stepType} (${stepType}): connect Jira or ServiceNow change gating by hand`);
        }
        if (count > 5) unsupported.push(`${name}: ${count} approvers required; V19 allows up to 5, so it was set to 5`);
        approvalHere = Math.max(approvalHere, Math.min(count, 5));
        steps.push({ name, sourceType: type, v19: "approval", environments: [] });
        continue;
      }
      if (stage.when) unsupported.push(`${name}: stage "when" condition (V19 runs every environment you deploy to; add the condition to your workflow)`);
      if (!/deployment/i.test(type)) { unsupported.push(`${name} (${type} stage)`); continue; }
      const envRef = str(obj(spec.environment)?.environmentRef) ?? str(obj(spec.infrastructure)?.environmentRef) ?? name;
      const env = envs.add(envRef === "<+input>" ? name : envRef);
      if (pendingApprovers) { env.requiresApproval = true; if (pendingApprovers > 1) env.approvalsRequired = Math.max(env.approvalsRequired ?? 1, pendingApprovers); }
      const deploymentType = str(spec.deploymentType) ?? "";
      const execution = obj(spec.execution);
      if (arr(execution?.rollbackSteps).length) unsupported.push(`${name}: rollback steps (use V19 rollback, or keep them in your workflow)`);
      if (arr(stage.failureStrategies).length) unsupported.push(`${name}: failure strategies (set retries in your workflow)`);
      let mapped = false;
      for (const step of flatten(arr(execution?.steps))) {
        const stepType = str(step.type) ?? "Unknown";
        const v19 = v19ForType(stepType === "Unknown" ? deploymentType : stepType);
        if (v19 === "approval") {
          env.requiresApproval = true;
          const count = approverCount(step);
          if (count > 5) unsupported.push(`${str(step.name) ?? stepType}: ${count} approvers required; V19 allows up to 5, so it was set to 5`);
          if (count > 1) env.approvalsRequired = Math.max(env.approvalsRequired ?? 1, Math.min(count, 5));
        }
        if (v19 === "manual") unsupported.push(`${str(step.name) ?? stepType} (${stepType})`);
        if (/canary|bluegreen|blue_green/i.test(stepType)) unsupported.push(`${str(step.name) ?? stepType} (${stepType}): V19 deploys with your workflow; set up the canary or blue-green steps there`);
        steps.push({ name: str(step.name) ?? stepType, sourceType: stepType, v19, environments: [env.slug] });
        mapped = true;
      }
      if (!mapped) steps.push({ name, sourceType: deploymentType || type, v19: v19ForType(deploymentType || type), environments: [env.slug] });
    }
    // An approval holds everything after it; later approvals can only raise the count.
    pendingApprovers = Math.max(pendingApprovers, approvalHere);
  }
  return { source: "harness", name: (str(pipeline.name) ?? str(pipeline.identifier) ?? "Harness pipeline").slice(0, 120), environments: envs.list(), steps, unsupported };
}

/**
 * Octopus Deploy deployment process JSON (Steps[].Actions[]), as returned by the
 * project's deployment process API or export. Environment IDs are resolved through an
 * optional "Environments" list of { Id, Name }; lifecycle phases add their environments.
 */
export function planFromOctopusProcess(text: string): ImportPlan {
  tooLarge(text);
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error("import_unreadable"); }
  const root = obj(doc);
  const process = obj(root?.DeploymentProcess) ?? root;
  if (!process || !Array.isArray(process.Steps)) throw new Error("import_unreadable");
  const names = new Map<string, string>();
  for (const e of arr(root?.Environments)) { const o = obj(e); const id = str(o?.Id), n = str(o?.Name); if (id && n) names.set(id, n); }
  const envName = (id: string) => names.get(id) ?? id;
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [], liftedToProd: string[] = [];
  const phases = arr(obj(root?.Lifecycle)?.Phases);
  for (const [pi, phase] of phases.entries()) {
    const p = obj(phase);
    for (const id of [...arr(p?.AutomaticDeploymentTargets), ...arr(p?.OptionalDeploymentTargets)]) if (str(id)) {
      const env = envs.add(envName(str(id)!));
      // The lifecycle's last phase is production in Octopus, whatever the environment is called ("US-East").
      if (phases.length > 1 && pi === phases.length - 1 && env.tier !== "prod") { env.tier = "prod"; liftedToProd.push(env.name); }
    }
    if (Number(p?.MinimumEnvironmentsBeforePromotion) > 0) unsupported.push(`Lifecycle phase ${str(p?.Name) ?? "(unnamed)"}: minimum environments before promotion (use a V19 promotion rule)`);
  }
  if (phases.length > 1) unsupported.push(`Lifecycle phase order (${phases.map((p) => str(obj(p)?.Name) ?? "?").join(" → ")}): set "promote from" rules in V19 branch policy`);
  const actions: Array<{ step: Record<string, unknown>; action: Record<string, unknown> }> = [];
  for (const s of arr(process.Steps)) {
    const step = obj(s);
    if (!step) continue;
    for (const a of arr(step.Actions)) { const action = obj(a); if (action) actions.push({ step, action }); }
  }
  // Every environment this project deploys to. In Octopus a step with no environments runs in all of them.
  for (const { action } of actions) for (const id of arr(action.Environments)) if (str(id)) envs.add(envName(str(id)!));
  if (envs.list().length === 0) for (const name of names.values()) envs.add(name);
  const everywhere = () => envs.all();
  for (const { step, action } of actions) {
    const type = str(action.ActionType) ?? "Unknown";
    const name = str(action.Name) ?? str(step.Name) ?? type;
    if (action.IsDisabled === true || step.IsDisabled === true) { unsupported.push(`${name}: disabled in Octopus, not imported`); continue; }
    const listed = arr(action.Environments).map(str).filter((x): x is string => !!x);
    const excluded = new Set(arr(action.ExcludedEnvironments).map(str).filter((x): x is string => !!x).map((id) => envName(id).toLowerCase()));
    const targets = (listed.length ? listed.map((id) => envs.add(envName(id))) : everywhere()).filter((e) => !excluded.has(e.name.toLowerCase()));
    if (arr(action.Channels).length) unsupported.push(`${name}: limited to channels (V19 has no channels; use branch policy)`);
    if (arr(action.TenantTags).length) unsupported.push(`${name}: limited to tenant tags (tag V19 environments tenant:<name> instead)`);
    // "Deploy a package" to Tentacles is Octopus's most common step: in V19 your workflow deploys the package.
    const v19 = /TentaclePackage|DeployPackage|Package$/i.test(type) ? "script" : v19ForType(type.replace(/^Octopus\./, ""));
    if (v19 === "script" && /TentaclePackage|DeployPackage|Package$/i.test(type)) unsupported.push(`${name} (${type}): deploys a package to Tentacles; deploy it from your workflow, which V19 runs`);
    if (v19 === "approval") {
      for (const env of targets) env.requiresApproval = true;
      // Who may approve (the CAB team) doesn't carry over by itself: without an approver group any owner or admin can approve.
      const props = obj(action.Properties);
      const teams = str(props?.["Octopus.Action.Manual.ResponsibleTeamIds"]);
      if (teams) unsupported.push(`${name}: only team(s) ${teams} could approve in Octopus. Create a V19 approver group with those people and set it on ${targets.map((e) => e.slug).join(", ")}`);
    }
    if (v19 === "manual") unsupported.push(`${name} (${type})`);
    steps.push({ name, sourceType: type, v19, environments: targets.map((e) => e.slug) });
  }
  const channels = arr(root?.Channels);
  if (channels.length) unsupported.push(`Channels (${channels.length}) and their version rules: use V19 branch policy per branch or tag`);
  const tenants = arr(root?.Tenants);
  if (tenants.length) unsupported.push(`Tenants (${tenants.length}): tag V19 environments tenant:<name> and ring:<n> for fan-out`);
  const variables = arr(obj(root?.VariableSet)?.Variables ?? root?.Variables);
  if (variables.length) {
    const sensitive = variables.filter((v) => obj(v)?.IsSensitive === true || obj(v)?.Type === "Sensitive").length;
    unsupported.push(`Variables (${variables.length}${sensitive ? `, ${sensitive} sensitive` : ""}): not imported. Add plain values as V19 variables; keep sensitive values in your secret manager`);
  }
  // Controls the export carries that this import doesn't create. Each is named, never dropped silently.
  const counted: Array<[string, string]> = [
    ["DeploymentFreezes", "Deployment freezes: recreate them in V19 (Deployment freeze; schedule ahead and scope by tags)"],
    ["Runbooks", "Runbooks: recreate them as V19 runbooks, including their approvals"],
    ["LibraryVariableSets", "Library variable sets: recreate plain values as V19 variable sets; keep sensitive values in your secret manager"],
    ["TenantVariables", "Tenant variables: add them as V19 variables per tenant environment"],
  ];
  for (const [key, text] of counted) { const n = arr(root?.[key]).length; if (n) unsupported.push(`${text} (${n} in the export)`); }
  if (liftedToProd.length) unsupported.push(`Treated as production because they are in the lifecycle's last phase: ${liftedToProd.join(", ")}`);
  if (envs.merged.length) unsupported.push(`Environments whose names differ only in spacing or punctuation were merged into one: ${envs.merged.join("; ")}`);
  for (const key of ["ReleaseRetentionPolicy", "TentacleRetentionPolicy"]) {
    const r = obj(root?.[key]) ?? obj(obj(root?.Lifecycle)?.[key]);
    if (r && Number(r.QuantityToKeep) > 0) unsupported.push(`${key}: keep ${r.QuantityToKeep} ${str(r.Unit) ?? "items"} (set retention for V19 evidence exports by hand)`);
  }
  return { source: "octopus", name: (str(root?.ProjectName) ?? str(root?.Name) ?? "Octopus project").slice(0, 120), environments: envs.list(), steps, unsupported };
}

/** The body of each top-level `keyword "label" { ... }` or `keyword { ... }` block in OCL text. */
function oclBlocks(text: string, keyword: string): Array<{ label: string | null; body: string }> {
  const out: Array<{ label: string | null; body: string }> = [];
  const re = new RegExp(`(^|\\n)\\s*${keyword}(?:\\s+"([^"\\n]*)")?\\s*\\{`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 1, i = re.lastIndex, inString = false;
    for (; i < text.length && depth > 0; i++) {
      const c = text[i];
      if (c === '"' && text[i - 1] !== "\\") inString = !inString;
      else if (!inString && c === "{") depth++;
      else if (!inString && c === "}") depth--;
    }
    if (depth !== 0) throw new Error("import_unreadable");
    out.push({ label: m[2] ?? null, body: text.slice(re.lastIndex, i - 1) });
    re.lastIndex = i;
  }
  return out;
}
const oclString = (body: string, key: string) => new RegExp(`(?:^|\\n)\\s*${key}\\s*=\\s*"([^"\\n]*)"`).exec(body)?.[1] ?? null;
const oclList = (body: string, key: string) => {
  const m = new RegExp(`(?:^|\\n)\\s*${key}\\s*=\\s*\\[([^\\]]*)\\]`).exec(body);
  return m ? [...m[1].matchAll(/"([^"\n]*)"/g)].map((x) => x[1]).filter(Boolean) : [];
};

/**
 * Octopus Config-as-Code deployment process (.octopus/deployment_process.ocl). Reads each
 * `step` and its `action` blocks: action_type, name and environments (environment slugs).
 */
export function planFromOctopusOcl(text: string): ImportPlan {
  tooLarge(text);
  const stepBlocks = oclBlocks(text, "step");
  if (stepBlocks.length === 0) throw new Error("import_unreadable");
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [];
  // First pass: every environment any action names. An action with none runs in all of them.
  for (const step of stepBlocks) for (const action of oclBlocks(step.body, "action")) for (const slug of oclList(action.body, "environments")) envs.add(slug);
  for (const step of stepBlocks) {
    const stepName = oclString(step.body, "name") ?? step.label ?? "Step";
    const actions = oclBlocks(step.body, "action");
    for (const action of actions.length ? actions : [{ label: null, body: step.body }]) {
      const type = oclString(action.body, "action_type") ?? "Unknown";
      const name = oclString(action.body, "name") ?? (actions.length > 1 ? action.label : null) ?? stepName;
      if (/(^|\n)\s*is_disabled\s*=\s*true/.test(action.body)) { unsupported.push(`${name}: disabled in Octopus, not imported`); continue; }
      const listed = oclList(action.body, "environments");
      const excluded = new Set(oclList(action.body, "excluded_environments"));
      const targets = (listed.length ? listed.map((slug) => envs.add(slug)) : envs.all()).filter((e) => !excluded.has(e.name));
      const v19 = v19ForType(type.replace(/^Octopus\./, ""));
      if (v19 === "approval") for (const env of targets) env.requiresApproval = true;
      if (v19 === "manual") unsupported.push(`${name} (${type})`);
      steps.push({ name, sourceType: type, v19, environments: targets.map((e) => e.slug) });
    }
  }
  return { source: "octopus", name: "Octopus project", environments: envs.list(), steps, unsupported };
}

/** Steps in a GitHub Actions job that point at a known deploy target. */
function actionsStepType(step: Record<string, unknown>): string {
  const uses = typeof step.uses === "string" ? step.uses.toLowerCase() : "";
  const run = typeof step.run === "string" ? step.run.toLowerCase() : "";
  if (/amazon-ecs-deploy|ecs-deploy/.test(uses) || /aws ecs (update-service|deploy)/.test(run)) return "ecs";
  if (/k8s-deploy|kubectl|helm|kustomize|argocd/.test(uses) || /\b(kubectl|helm|kustomize)\b/.test(run)) return "kubernetes";
  if (/serverless|lambda|sam-/.test(uses) || /\b(serverless deploy|sam deploy|aws lambda update-function-code)\b/.test(run)) return "serverless";
  if (run) return "script";
  return uses || "Unknown";
}

/**
 * GitHub Actions workflow YAML: every job with an `environment:` becomes a V19 environment,
 * and its steps are mapped to the closest V19 template. Required reviewers live in GitHub's
 * environment settings, not in the file, so approvals are not inferred from YAML.
 */
export function planFromGithubActionsWorkflow(text: string): ImportPlan {
  tooLarge(text);
  let doc: unknown;
  try { doc = parseYaml(text, { maxAliasCount: 50 }); } catch { throw new Error("import_unreadable"); }
  const jobs = obj(obj(doc)?.jobs);
  if (!jobs) throw new Error("import_unreadable");
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [];
  for (const [jobId, raw] of Object.entries(jobs)) {
    const job = obj(raw);
    if (!job) continue;
    const envValue = job.environment;
    const envName = str(envValue) ?? str(obj(envValue)?.name);
    if (!envName || /\$\{\{/.test(envName)) continue;
    const env = envs.add(envName);
    const jobName = str(job.name) ?? jobId;
    const kinds = arr(job.steps).map((s) => obj(s)).filter((s): s is Record<string, unknown> => !!s).map(actionsStepType);
    const deploy = kinds.find((k) => k === "ecs" || k === "kubernetes" || k === "serverless") ?? (kinds.includes("script") ? "script" : "Unknown");
    const v19 = v19ForType(deploy);
    if (v19 === "manual") unsupported.push(`${jobName} (no recognized deploy step)`);
    steps.push({ name: jobName, sourceType: deploy === "ecs" ? "ECS deploy" : deploy, v19, environments: [env.slug] });
  }
  if (steps.length === 0) throw new Error("import_unreadable");
  return { source: "github_actions", name: (str(obj(doc)?.name) ?? "GitHub Actions workflow").slice(0, 120), environments: envs.list(), steps, unsupported };
}

const GITLAB_RESERVED = new Set(["stages", "variables", "default", "include", "workflow", "image", "services", "cache", "before_script", "after_script", "spec"]);

/**
 * GitLab CI (.gitlab-ci.yml): every job with an `environment:` becomes a V19 environment, with
 * its script mapped to the closest V19 template. `when: manual` on a job targeting an
 * environment is GitLab's manual deploy gate, so that environment is marked as needing approval.
 * Hidden jobs (names starting with ".") and dynamic environment names are skipped.
 */
export function planFromGitlabCi(text: string): ImportPlan {
  tooLarge(text);
  let doc: unknown;
  try { doc = parseYaml(text, { maxAliasCount: 50, merge: true }); } catch { throw new Error("import_unreadable"); }
  const root = obj(doc);
  if (!root) throw new Error("import_unreadable");
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [];
  for (const [jobId, raw] of Object.entries(root)) {
    if (GITLAB_RESERVED.has(jobId) || jobId.startsWith(".")) continue;
    const job = obj(raw);
    if (!job) continue;
    const envName = str(job.environment) ?? str(obj(job.environment)?.name);
    if (!envName || /\$/.test(envName)) continue;
    if (str(obj(job.environment)?.action) === "stop") continue;
    const env = envs.add(envName);
    if (job.when === "manual") env.requiresApproval = true;
    const script = arr(job.script).filter((l): l is string => typeof l === "string").join("\n");
    const image = str(job.image) ?? str(obj(job.image)?.name) ?? "";
    const kind = actionsStepType({ run: script, uses: image });
    const v19 = v19ForType(kind === "ecs" ? "ecs" : kind);
    if (v19 === "manual") unsupported.push(`${jobId} (no recognized deploy step)`);
    steps.push({ name: jobId, sourceType: kind === "ecs" ? "ECS deploy" : kind, v19, environments: [env.slug] });
  }
  if (steps.length === 0) throw new Error("import_unreadable");
  return { source: "gitlab_ci", name: "GitLab CI pipeline", environments: envs.list(), steps, unsupported };
}

/** Each `stage('Name') { ... }` block in a declarative Jenkinsfile, in order. */
function jenkinsStages(text: string): Array<{ name: string; body: string }> {
  const out: Array<{ name: string; body: string }> = [];
  const re = /\bstage\s*\(\s*(['"])([^'"\n]{1,120})\1\s*\)\s*\{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    let depth = 1, i = re.lastIndex, quote: string | null = null;
    for (; i < text.length && depth > 0; i++) {
      const c = text[i];
      if (quote) { if (c === quote && text[i - 1] !== "\\") quote = null; continue; }
      if (c === "'" || c === '"') quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
    }
    if (depth !== 0) throw new Error("import_unreadable");
    out.push({ name: m[2].trim(), body: text.slice(re.lastIndex, i - 1) });
    re.lastIndex = i;
  }
  return out;
}

const DEPLOY_STAGE = /\b(deploy|release|promote|rollout|ship)\b/i;

/** Environment named by a deploy stage: "Deploy to production" -> "production", "Release staging" -> "staging". */
function jenkinsEnvironmentName(stage: string): string | null {
  const m = /\b(?:deploy|release|promote|rollout|ship)(?:\s+(?:to|into|on))?\s+([A-Za-z0-9][A-Za-z0-9 _.-]{0,40})/i.exec(stage);
  return m ? m[1].trim() : null;
}

/**
 * Declarative Jenkinsfile: every stage whose name says it deploys ("Deploy to staging",
 * "Release production") becomes a V19 environment named from the stage. An `input` step marks an
 * approval for that stage, or for the next deploy stage when it sits in its own stage. Each deploy
 * stage's shell commands map to the closest V19 template. Groovy logic is not executed.
 */
export function planFromJenkinsfile(text: string): ImportPlan {
  tooLarge(text);
  if (!/\bpipeline\s*\{/.test(text)) throw new Error("import_unreadable");
  const stages = jenkinsStages(text);
  if (stages.length === 0) throw new Error("import_unreadable");
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [];
  let pendingApproval = false;
  for (const stage of stages) {
    const hasInput = /\binput\s*(\(|message\s*:|\{)/.test(stage.body);
    const envName = DEPLOY_STAGE.test(stage.name) ? jenkinsEnvironmentName(stage.name) : null;
    if (!envName) {
      if (hasInput) { pendingApproval = true; steps.push({ name: stage.name, sourceType: "input", v19: "approval", environments: [] }); }
      else unsupported.push(`${stage.name} (not a deploy stage)`);
      continue;
    }
    const env = envs.add(envName);
    if (hasInput || pendingApproval) { env.requiresApproval = true; pendingApproval = false; }
    const commands = [...stage.body.matchAll(/\b(?:sh|bat|powershell)\s*\(?\s*(?:script\s*:\s*)?(['"]{1,3})([\s\S]*?)\1/g)].map((c) => c[2]).join("\n");
    const kind = actionsStepType({ run: commands, uses: "" });
    const v19 = v19ForType(kind === "ecs" ? "ecs" : kind);
    if (v19 === "manual") unsupported.push(`${stage.name} (no recognized deploy command)`);
    steps.push({ name: stage.name, sourceType: kind === "ecs" ? "ECS deploy" : kind, v19, environments: [env.slug] });
  }
  if (envs.list().length === 0) throw new Error("import_unreadable");
  return { source: "jenkins", name: "Jenkins pipeline", environments: envs.list(), steps, unsupported };
}

export function planImport(source: ImportSource, text: string): ImportPlan {
  return requireProductionApproval(
    source === "jenkins" ? planFromJenkinsfile(text)
    : source === "gitlab_ci" ? planFromGitlabCi(text)
    : source === "github_actions" ? planFromGithubActionsWorkflow(text)
    : source === "harness" ? planFromHarnessPipeline(text)
    // Octopus: JSON from the API, or OCL from a Config-as-Code repository.
    : typeof text === "string" && text.trimStart().startsWith("{") ? planFromOctopusProcess(text) : planFromOctopusOcl(text));
}

/**
 * Fail closed: an imported production environment always needs at least one approval, even when
 * the source had none (or the importer could not see it). Said plainly so the customer can check.
 */
export function requireProductionApproval(plan: ImportPlan): ImportPlan {
  const added: string[] = [];
  const environments = plan.environments.map((e) => {
    if (e.tier !== "prod" || e.requiresApproval) return e;
    added.push(e.name);
    return { ...e, requiresApproval: true };
  });
  if (!added.length) return plan;
  return { ...plan, environments, unsupported: [...plan.unsupported, `${added.join(", ")}: production with no approval found in the source. V19 will require 1 approval; change it under Governance if that is wrong`] };
}

/** A plan earns the import period only if it actually deploys somewhere. */
/** The 6 free months are a switching offer: only Harness and Octopus imports earn them. */
export const planQualifiesForGrace = (plan: ImportPlan) =>
  (plan.source === "harness" || plan.source === "octopus") && plan.environments.length > 0 && plan.steps.some((s) => s.v19 !== "approval");

/**
 * The 6 free months count from the first qualifying import or from the day service charging
 * starts, whichever is later, so an early import still gets 6 charge-free months.
 */
export function importGraceUntil(firstImportAt: Date | null | undefined): Date | null {
  if (!firstImportAt) return null;
  const chargingStarts = new Date(`${SERVICE_PRICING.chargingStarts}T00:00:00Z`);
  const d = new Date(Math.max(firstImportAt.getTime(), chargingStarts.getTime()));
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + IMPORT_GRACE_MONTHS);
  // Clamp to the month's last day: 31 August + 6 months is 29 February, not 2 March.
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}
