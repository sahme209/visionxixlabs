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

export type ImportSource = "harness" | "octopus";
export type V19Tier = "dev" | "test" | "qa" | "uat" | "stage" | "preprod" | "prod";

export interface ImportEnvironment { slug: string; name: string; tier: V19Tier; requiresApproval: boolean }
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
  const n = name.toLowerCase();
  if (/(^|[^a-z])(pre-?prod|preproduction)([^a-z]|$)/.test(n)) return "preprod";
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
  add(name: string): ImportEnvironment {
    const key = name.trim();
    let env = this.byName.get(key.toLowerCase());
    if (!env) {
      env = { slug: slugFor(key), name: key.slice(0, 80), tier: tierForName(key), requiresApproval: false };
      this.byName.set(key.toLowerCase(), env);
    }
    return env;
  }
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
  let approvalPending = false;
  const stages: Record<string, unknown>[] = [];
  for (const item of arr(pipeline.stages)) {
    const o = obj(item);
    if (o?.stage) stages.push(obj(o.stage)!);
    for (const p of arr(o?.parallel)) { const s = obj(obj(p)?.stage); if (s) stages.push(s); }
  }
  for (const stage of stages) {
    const type = str(stage.type) ?? "Unknown", name = str(stage.name) ?? type;
    const spec = obj(stage.spec) ?? {};
    if (/approval/i.test(type)) { approvalPending = true; steps.push({ name, sourceType: type, v19: "approval", environments: [] }); continue; }
    if (!/deployment/i.test(type)) { unsupported.push(`${name} (${type} stage)`); continue; }
    const envRef = str(obj(spec.environment)?.environmentRef) ?? str(obj(spec.infrastructure)?.environmentRef) ?? name;
    const env = envs.add(envRef === "<+input>" ? name : envRef);
    if (approvalPending) { env.requiresApproval = true; approvalPending = false; }
    const deploymentType = str(spec.deploymentType) ?? "";
    const stepNodes: unknown[] = [...arr(obj(spec.execution)?.steps)];
    let mapped = false;
    while (stepNodes.length) {
      const node = obj(stepNodes.shift());
      const group = obj(node?.stepGroup);
      if (group) { stepNodes.push(...arr(group.steps)); continue; }
      for (const p of arr(node?.parallel)) stepNodes.push(p);
      const step = obj(node?.step);
      if (!step) continue;
      const stepType = str(step.type) ?? "Unknown";
      const v19 = v19ForType(stepType === "Unknown" ? deploymentType : stepType);
      if (v19 === "approval") env.requiresApproval = true;
      if (v19 === "manual") unsupported.push(`${str(step.name) ?? stepType} (${stepType})`);
      steps.push({ name: str(step.name) ?? stepType, sourceType: stepType, v19, environments: [env.slug] });
      mapped = true;
    }
    if (!mapped) steps.push({ name, sourceType: deploymentType || type, v19: v19ForType(deploymentType || type), environments: [env.slug] });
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
  const envs = new EnvBook(), steps: ImportStep[] = [], unsupported: string[] = [];
  for (const phase of arr(obj(root?.Lifecycle)?.Phases)) {
    const p = obj(phase);
    for (const id of [...arr(p?.AutomaticDeploymentTargets), ...arr(p?.OptionalDeploymentTargets)]) if (str(id)) envs.add(envName(str(id)!));
  }
  for (const s of arr(process.Steps)) {
    const step = obj(s);
    if (!step) continue;
    for (const a of arr(step.Actions)) {
      const action = obj(a);
      if (!action) continue;
      const type = str(action.ActionType) ?? "Unknown";
      const name = str(action.Name) ?? str(step.Name) ?? type;
      const targets = arr(action.Environments).map(str).filter((x): x is string => !!x).map((id) => envs.add(envName(id)));
      const v19 = v19ForType(type.replace(/^Octopus\./, ""));
      if (v19 === "approval") for (const env of targets) env.requiresApproval = true;
      if (v19 === "manual") unsupported.push(`${name} (${type})`);
      steps.push({ name, sourceType: type, v19, environments: targets.map((e) => e.slug) });
    }
  }
  return { source: "octopus", name: (str(root?.ProjectName) ?? str(root?.Name) ?? "Octopus project").slice(0, 120), environments: envs.list(), steps, unsupported };
}

export function planImport(source: ImportSource, text: string): ImportPlan {
  return source === "harness" ? planFromHarnessPipeline(text) : planFromOctopusProcess(text);
}

/** A plan earns the import period only if it actually deploys somewhere. */
export const planQualifiesForGrace = (plan: ImportPlan) =>
  plan.environments.length > 0 && plan.steps.some((s) => s.v19 !== "approval");

export function importGraceUntil(firstImportAt: Date | null | undefined): Date | null {
  if (!firstImportAt) return null;
  const d = new Date(firstImportAt);
  d.setUTCMonth(d.getUTCMonth() + IMPORT_GRACE_MONTHS);
  return d;
}
