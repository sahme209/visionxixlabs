/**
 * Terraform plan review: reads what Terraform (or OpenTofu) itself says it will do, from `terraform show -json` of a
 * saved plan that the customer's CI sends, and says it in plain words before anyone approves.
 *
 * parseTfPlanUpload checks the upload and keeps facts only: each resource's address, type and action, the names of
 * changed attributes, why Terraform replaces or destroys it, drift Terraform found, and what the rules saw. Rules read
 * attribute values while parsing (an ingress rule to 0.0.0.0/0, deletion protection turned off) but no value is kept,
 * and values Terraform marks sensitive are never read. judgeTfPlans then applies the environment's policy tags
 * (tf-block|tf-warn|tf-off:<rule>, shared with the Terraform file review) to the plans for that environment.
 *
 * Honesty rules: V19 never runs Terraform, so a plan is what CI says it planned, for the commit CI names; V19 says
 * so. A plan for another environment says nothing about this one. A plan that errored or was targeted is not the
 * whole change. A plan made more than a day ago was made against older state. Nothing here says a change is safe;
 * "nothing unusual found" is the most it says. Pure: no I/O, the clock is passed in.
 */
import { TF_DATA_TYPE } from "../tfReview/tfReviewKernel";
import {
  TF_PLAN_MAX_KEPT, TF_PLAN_RULES, TF_PLAN_RULE_IDS, tfPlanCountsWords,
  type TfPlanAction, type TfPlanCounts, type TfPlanFacts, type TfPlanFinding, type TfPlanRecord, type TfPlanReport, type TfPlanResource,
  type TfPlanRule, type TfPlanSeverity, type TfPlanSignal, type TfPlanTool, type TfResourceAction,
} from "./tfPlanRules";

export const TF_PLAN_MAX_BYTES = 8 * 1024 * 1024;
export const TF_PLAN_MAX_RESOURCES = 10_000;
/** Destroys and replaces at or above this count are "many". */
export const TF_PLAN_MASS_DESTROY = 10;
/** A plan older than this was made against older state. */
export const TF_PLAN_STALE_MS = 24 * 3_600_000;

export type TfPlanUploadError =
  | "invalid_body" | "invalid_repository" | "invalid_commit" | "invalid_root" | "invalid_workspace" | "invalid_environment"
  | "invalid_tool" | "plan_missing" | "not_a_plan" | "too_many_resources";

const REPOSITORY = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const ROOT = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const NAME = /^[A-Za-z0-9._-]{1,90}$/;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = 300): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);

/** Normalises a root folder: no leading "./" or "/", no trailing "/", "." for the repository root. */
export function normaliseRoot(raw: unknown): string | null {
  if (raw === undefined || raw === null) return ".";
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/^\.\/+/, "").replace(/^\/+/, "").replace(/\/+$/, "");
  if (s === "" || s === ".") return ".";
  if (s.length > 200 || !ROOT.test(s) || s.split("/").some((p) => p === "." || p === "..")) return null;
  return s;
}

/** Types whose name matches the data pattern but hold no data themselves (a bucket's policy, a database's subnet group). */
const NOT_DATA = /(_policy|_acl|_iam_(member|binding|policy)|_notification|_versioning|_lifecycle_configuration|_public_access_block|_ownership_controls|_cors_configuration|_logging|_website_configuration|_server_side_encryption_configuration|_attachment|_association|_parameter_group|_subnet_group|_option_group|_object)$/;
export const holdsData = (type: string): boolean => TF_DATA_TYPE.test(type) && !NOT_DATA.test(type);

function actionOf(rc: Obj, change: Obj): TfResourceAction | null {
  const actions = Array.isArray(change.actions) ? change.actions.filter((a): a is string => typeof a === "string") : [];
  const key = actions.join(",");
  if (key === "create") return "create";
  if (key === "update") return "update";
  if (key === "delete") return "delete";
  if (key === "delete,create" || key === "create,delete") return "replace";
  if (key === "read") return "read";
  if (key === "forget") return "forget";
  if (key === "no-op") {
    if (isObj(change.importing)) return "import";
    if (str(rc.previous_address)) return "move";
    return null;
  }
  return null;
}

const REASON_WORDS: Record<string, string> = {
  delete_because_no_resource_config: "it is no longer in the files",
  delete_because_no_module: "its module is no longer in the files",
  delete_because_count_index: "its count went down",
  delete_because_each_key: "its key left for_each",
  delete_because_wrong_repetition: "count or for_each changed on it",
  delete_because_no_move_target: "a moved block points to an address that does not exist",
  replace_because_cannot_update: "an attribute that cannot change in place changes",
  replace_because_tainted: "it is marked tainted",
  replace_by_request: "someone asked for it (-replace)",
  replace_by_triggers: "a replace_triggered_by reference changed",
};

/** Leaves of a JSON value with their paths; arrays add [i]. */
function leaves(value: unknown, path: string[] = [], out: Array<{ path: string[]; value: unknown }> = [], budget = { n: 5_000 }): Array<{ path: string[]; value: unknown }> {
  if (budget.n-- <= 0) return out;
  if (Array.isArray(value)) value.forEach((v, i) => leaves(v, [...path, `[${i}]`], out, budget));
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) leaves(v, [...path, k], out, budget);
  else out.push({ path, value });
  return out;
}

/** True when Terraform marks this path (or a parent) sensitive. */
function sensitiveAt(mask: unknown, path: string[]): boolean {
  let m: unknown = mask;
  for (const p of path) {
    if (m === true) return true;
    if (Array.isArray(m)) { const i = Number(p.slice(1, -1)); m = Number.isInteger(i) ? m[i] : undefined; }
    else if (isObj(m)) m = m[p];
    else return false;
  }
  return m === true;
}

const pathWords = (path: string[]) => path.filter((p) => !p.startsWith("[")).join(".");
const lastKey = (path: string[]) => [...path].reverse().find((p) => !p.startsWith("["))?.toLowerCase() ?? "";

const WORLD = new Set(["0.0.0.0/0", "::/0"]);
const CIDR_KEY = /(cidr|source_address_prefix|source_ranges|ip_range|prefixes|source_address_prefixes|ip_ranges|address_prefix)/;
const PUBLIC_TRUE = new Set(["publicly_accessible", "public_network_access_enabled", "allow_blob_public_access", "allow_nested_items_to_be_public"]);
const BLOCK_PUBLIC = new Set(["block_public_acls", "block_public_policy", "ignore_public_acls", "restrict_public_buckets"]);
const ENCRYPTED = new Set(["encrypted", "storage_encrypted", "encryption_enabled", "enable_encryption", "kms_encrypted", "server_side_encryption_enabled"]);
const GUARD_TRUE = new Set(["deletion_protection", "deletion_protection_enabled", "termination_protection", "enable_deletion_protection", "disable_api_termination"]);
const PUBLIC_MEMBER = new Set(["allusers", "allauthenticatedusers"]);
const WIDE_ROLES = new Set(["roles/owner", "roles/editor", "owner", "contributor"]);

function wildcardPolicy(text: string): boolean {
  if (!text.includes("Statement")) return false;
  try {
    const doc = JSON.parse(text) as unknown;
    const statements = isObj(doc) ? (Array.isArray(doc.Statement) ? doc.Statement : [doc.Statement]) : [];
    return statements.some((s) => isObj(s) && s.Effect === "Allow" && (s.Action === "*" || (Array.isArray(s.Action) && s.Action.includes("*"))));
  } catch {
    return false;
  }
}

/** What the rules see in one resource's change. Values are read here and never kept. */
function signalsFor(rc: Obj, change: Obj, address: string, type: string, action: TfResourceAction): TfPlanSignal[] {
  const out: TfPlanSignal[] = [];
  const reason = str(rc.action_reason, 80);
  const reasonWords = reason ? REASON_WORDS[reason] ?? null : null;
  if (action === "delete" && holdsData(type)) out.push({ rule: "data-destroyed", address, why: `${address} will be destroyed${reasonWords ? ` because ${reasonWords}` : ""}.` });
  if (action === "replace" && holdsData(type)) {
    const because = replacePaths(change);
    out.push({ rule: "data-replaced", address, why: `${address} will be destroyed and created again${because.length ? ` because ${because.slice(0, 3).join(", ")} cannot change in place` : reasonWords ? ` because ${reasonWords}` : ""}.` });
  }
  if (action !== "create" && action !== "update" && action !== "replace") return out;

  const egress = /egress|outbound/i.test(type) || (isObj(change.after) && typeof change.after.type === "string" && change.after.type === "egress") || (isObj(change.after) && typeof change.after.direction === "string" && /outbound/i.test(change.after.direction));
  const beforeLeaves = new Map<string, unknown>();
  for (const l of leaves(change.before)) beforeLeaves.set(l.path.join("/"), l.value);
  const beforeValues = new Set([...beforeLeaves.entries()].map(([p, v]) => `${p.replace(/\[\d+\]/g, "[]")}=${JSON.stringify(v)}`));
  const isNew = (path: string[], v: unknown) => !beforeValues.has(`${path.join("/").replace(/\[\d+\]/g, "[]")}=${JSON.stringify(v)}`);
  const seen = new Set<string>();
  const add = (rule: TfPlanRule, why: string) => { if (!seen.has(rule)) { seen.add(rule); out.push({ rule, address, why }); } };

  for (const { path, value } of leaves(change.after)) {
    if (sensitiveAt(change.after_sensitive, path)) continue;
    const key = lastKey(path);
    const where = pathWords(path) || key;
    if (!egress && !path.some((p) => /egress/i.test(p)) && CIDR_KEY.test(key) && typeof value === "string" && (WORLD.has(value) || (/source_address_prefix/.test(key) && (value === "*" || value === "Internet"))) && isNew(path, value)) {
      add("open-to-world", `${address}: ${where} lets in ${value}.`);
    }
    if (PUBLIC_TRUE.has(key) && value === true && isNew(path, value)) add("public-access", `${address}: ${where} becomes true.`);
    if (key === "acl" && typeof value === "string" && /^public-read/.test(value) && isNew(path, value)) add("public-access", `${address}: acl becomes ${value}.`);
    if (BLOCK_PUBLIC.has(key) && value === false && isNew(path, value)) add("public-access", `${address}: ${where} becomes false.`);
    if ((key === "member" || key === "members") && typeof value === "string" && PUBLIC_MEMBER.has(value.toLowerCase()) && isNew(path, value)) add("public-access", `${address}: grants ${value}.`);
    if (typeof value === "string" && value.length < 64_000 && wildcardPolicy(value) && isNew(path, value)) add("iam-wildcard", `${address}: ${where} allows every action (Action "*").`);
    if ((key === "role" || key === "role_definition_name") && typeof value === "string" && WIDE_ROLES.has(value.toLowerCase()) && isNew(path, value)) add("iam-wildcard", `${address}: grants the ${value} role.`);
    const before = beforeLeaves.get(path.join("/"));
    if (ENCRYPTED.has(key) && value === false && before === true) add("encryption-off", `${address}: ${where} goes from true to false.`);
    if (GUARD_TRUE.has(key) && value === false && before === true) add("destroy-guard-off", `${address}: ${where} goes from true to false.`);
    if ((key === "force_destroy" || key === "skip_final_snapshot") && value === true && before === false) add("destroy-guard-off", `${address}: ${where} goes from false to true.`);
  }
  return out;
}

function replacePaths(change: Obj): string[] {
  const paths = Array.isArray(change.replace_paths) ? change.replace_paths : [];
  const names: string[] = [];
  for (const p of paths) {
    const first = Array.isArray(p) ? p.find((x): x is string => typeof x === "string") : null;
    if (first && !names.includes(first) && first.length <= 80) names.push(first);
    if (names.length >= 10) break;
  }
  return names;
}

function changedNames(change: Obj): string[] {
  const before = isObj(change.before) ? change.before : {};
  const after = isObj(change.after) ? change.after : {};
  const unknown = isObj(change.after_unknown) ? change.after_unknown : {};
  const names = new Set<string>();
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) names.add(k);
  for (const [k, v] of Object.entries(unknown)) if (v === true || isObj(v) || Array.isArray(v)) if (JSON.stringify(v).includes("true")) names.add(k);
  return [...names].filter((n) => n.length <= 80).sort().slice(0, 20);
}

const countUnknown = (v: unknown): number => leaves(v).filter((l) => l.value === true).length;

const ORDER: TfResourceAction[] = ["delete", "replace", "create", "update", "import", "move", "forget", "read"];

export function parseTfPlanUpload(body: unknown): { ok: true; value: TfPlanFacts } | { ok: false; error: TfPlanUploadError } {
  if (!isObj(body)) return { ok: false, error: "invalid_body" };
  const repository = typeof body.repository === "string" ? body.repository.trim() : "";
  if (!REPOSITORY.test(repository) || repository.includes("..")) return { ok: false, error: "invalid_repository" };
  const commit = typeof body.commit === "string" ? body.commit.trim().toLowerCase() : "";
  if (!COMMIT.test(commit)) return { ok: false, error: "invalid_commit" };
  const root = normaliseRoot(body.root);
  if (!root) return { ok: false, error: "invalid_root" };
  let workspace: string | null = null;
  if (body.workspace !== undefined && body.workspace !== null && body.workspace !== "" && body.workspace !== "default") {
    if (typeof body.workspace !== "string" || !NAME.test(body.workspace)) return { ok: false, error: "invalid_workspace" };
    workspace = body.workspace;
  }
  let environment: string | null = null;
  if (body.environment !== undefined && body.environment !== null && body.environment !== "") {
    if (typeof body.environment !== "string" || !NAME.test(body.environment)) return { ok: false, error: "invalid_environment" };
    environment = body.environment.toLowerCase();
  }
  const toolRaw = body.tool === undefined || body.tool === null ? "terraform" : body.tool;
  const tool: TfPlanTool | null = toolRaw === "terraform" ? "terraform" : toolRaw === "opentofu" || toolRaw === "tofu" ? "opentofu" : null;
  if (!tool) return { ok: false, error: "invalid_tool" };

  const plan = typeof body.plan === "string" ? safeParse(body.plan) : body.plan;
  if (plan === undefined || plan === null) return { ok: false, error: "plan_missing" };
  if (!isObj(plan) || typeof plan.format_version !== "string" || (!("resource_changes" in plan) && !("planned_values" in plan))) return { ok: false, error: "not_a_plan" };
  const rcs = Array.isArray(plan.resource_changes) ? plan.resource_changes : [];
  if (rcs.length > TF_PLAN_MAX_RESOURCES) return { ok: false, error: "too_many_resources" };

  const counts: TfPlanCounts = { create: 0, update: 0, replace: 0, delete: 0, read: 0, move: 0, import: 0, forget: 0 };
  const resources: TfPlanResource[] = [];
  const signals: TfPlanSignal[] = [];
  let unknownValues = 0;
  for (const rc of rcs) {
    if (!isObj(rc) || !isObj(rc.change)) continue;
    const address = str(rc.address, 300);
    const type = str(rc.type, 120) ?? "";
    if (!address) continue;
    const action = actionOf(rc, rc.change);
    if (!action) continue;
    counts[action]++;
    if (rc.mode === "data") continue;
    resources.push({
      address, type, action,
      changed: action === "update" || action === "replace" ? changedNames(rc.change) : [],
      replaceBecause: action === "replace" ? replacePaths(rc.change) : [],
      reason: str(rc.action_reason, 80),
      previousAddress: str(rc.previous_address, 300),
    });
    unknownValues += countUnknown(rc.change.after_unknown);
    signals.push(...signalsFor(rc, rc.change, address, type, action));
  }
  resources.sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action) || a.address.localeCompare(b.address));
  const destroys = counts.delete + counts.replace;
  if (destroys >= TF_PLAN_MASS_DESTROY) signals.push({ rule: "mass-destroy", address: null, why: `The plan destroys ${counts.delete} and replaces ${counts.replace} resources.` });

  const driftList = Array.isArray(plan.resource_drift) ? plan.resource_drift.filter((d): d is Obj => isObj(d) && typeof d.address === "string") : [];
  const driftAddresses = driftList.map((d) => d.address as string).filter((a) => a.length <= 300).slice(0, 50);
  if (driftList.length) signals.push({ rule: "drift-found", address: driftAddresses[0] ?? null, why: `Terraform found ${driftList.length === 1 ? "1 resource" : `${driftList.length} resources`} changed outside Terraform: ${driftAddresses.slice(0, 3).join(", ")}${driftList.length > 3 ? ", …" : ""}.` });

  const errored = plan.errored === true;
  const complete = plan.complete !== false;
  if (errored || !complete) signals.push({ rule: "plan-incomplete", address: null, why: errored ? "Terraform reported an error while planning, so this plan stops part way." : "Terraform says this plan is not complete (for example it was made with -target, or a deferred change waits for another apply)." });

  const outputsChanged = isObj(plan.output_changes)
    ? Object.entries(plan.output_changes).filter(([, v]) => isObj(v) && Array.isArray(v.actions) && v.actions.join(",") !== "no-op").map(([k]) => k).filter((k) => k.length <= 80).sort().slice(0, 20)
    : [];

  return {
    ok: true,
    value: {
      repository, commit, root, workspace, environment, tool,
      toolVersion: typeof plan.terraform_version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(plan.terraform_version) ? plan.terraform_version : null,
      complete, errored, counts,
      resources: resources.slice(0, TF_PLAN_MAX_KEPT), truncated: resources.length > TF_PLAN_MAX_KEPT,
      drift: { count: driftList.length, addresses: driftAddresses },
      unknownValues, outputsChanged, signals,
    },
  };
}

function safeParse(text: string): unknown {
  try { return JSON.parse(text); } catch { return undefined; }
}

export function tfPlanPolicyFromTags(tags: readonly string[]): { actions: Record<TfPlanRule, TfPlanAction>; changed: Array<{ rule: TfPlanRule; action: Exclude<TfPlanAction, "off"> }>; off: TfPlanRule[] } {
  const actions = Object.fromEntries(TF_PLAN_RULE_IDS.map((r) => [r, TF_PLAN_RULES[r].action])) as Record<TfPlanRule, TfPlanAction>;
  for (const raw of tags) {
    const m = raw.trim().toLowerCase().match(/^tf-(block|warn|off):([a-z-]+)$/);
    if (m && (TF_PLAN_RULE_IDS as string[]).includes(m[2])) actions[m[2] as TfPlanRule] = m[1] as TfPlanAction;
  }
  const changed = TF_PLAN_RULE_IDS.filter((r) => actions[r] !== "off" && actions[r] !== TF_PLAN_RULES[r].action).map((r) => ({ rule: r, action: actions[r] as Exclude<TfPlanAction, "off"> }));
  return { actions, changed, off: TF_PLAN_RULE_IDS.filter((r) => actions[r] === "off") };
}

const SEVERITY_ORDER: TfPlanSeverity[] = ["critical", "high", "medium", "low"];
const planName = (f: Pick<TfPlanFacts, "root" | "workspace">) => `${f.root}${f.workspace ? ` (${f.workspace})` : ""}`;
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * The plans for one environment, judged by its policy. Null when CI sent no plan for this commit at all.
 * `environment` is the subject's environment (slug and name); null means the approval names none, and every plan counts.
 */
export function judgeTfPlans(input: { records: readonly TfPlanRecord[]; environment: { slug: string; name: string } | null; tags?: readonly string[]; now: Date }): TfPlanReport | null {
  if (!input.records.length) return null;
  const slug = input.environment?.slug.toLowerCase() ?? null;
  const name = input.environment?.name.toLowerCase() ?? null;
  const forThis = (env: string | null) => env === null || slug === null || env === slug || env === name;
  const newest = new Map<string, TfPlanRecord>();
  const other = new Set<string>();
  for (const r of input.records) {
    if (!forThis(r.facts.environment)) { other.add(r.facts.environment as string); continue; }
    const key = `${r.facts.root}\u0000${r.facts.workspace ?? ""}\u0000${r.facts.environment ?? ""}`;
    const was = newest.get(key);
    if (!was || was.receivedAt < r.receivedAt) newest.set(key, r);
  }
  const policy = tfPlanPolicyFromTags(input.tags ?? []);
  const records = [...newest.values()].sort((a, b) => a.facts.root.localeCompare(b.facts.root) || (a.facts.workspace ?? "").localeCompare(b.facts.workspace ?? ""));
  const otherEnvironments = [...other].sort();
  const counts: TfPlanCounts = { create: 0, update: 0, replace: 0, delete: 0, read: 0, move: 0, import: 0, forget: 0 };
  const findings: TfPlanFinding[] = [];
  const resources: TfPlanReport["resources"] = [];
  const plans: TfPlanReport["plans"] = [];
  for (const r of records) {
    const f = r.facts;
    for (const k of Object.keys(counts) as Array<keyof TfPlanCounts>) counts[k] += f.counts[k] ?? 0;
    const stale = input.now.getTime() - Date.parse(r.receivedAt) > TF_PLAN_STALE_MS;
    plans.push({ root: f.root, workspace: f.workspace, environment: f.environment, tool: f.tool, toolVersion: f.toolVersion, counts: f.counts, complete: f.complete, errored: f.errored, receivedAt: r.receivedAt, digest: r.digest, stale });
    for (const res of f.resources) resources.push({ ...res, plan: planName(f) });
    for (const s of f.signals) {
      const action = policy.actions[s.rule];
      if (!action || action === "off") continue;
      const rule = TF_PLAN_RULES[s.rule];
      findings.push({ rule: s.rule, severity: rule.severity, action, plan: planName(f), address: s.address, why: s.why, fix: rule.fix });
    }
  }
  findings.sort((a, b) => (a.action === b.action ? 0 : a.action === "block" ? -1 : 1) || SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || (a.address ?? "").localeCompare(b.address ?? ""));
  resources.sort((a, b) => ORDER.indexOf(a.action) - ORDER.indexOf(b.action) || a.address.localeCompare(b.address));

  const where = input.environment ? input.environment.name : "this environment";
  if (!records.length) {
    return {
      verdict: "not_checked", plans, otherEnvironments, counts, findings, resources, policy: { off: policy.off, changed: policy.changed },
      sentence: `CI sent Terraform plans for this commit for ${otherEnvironments.join(", ")}, not for ${where}. A plan for one environment says nothing about another; plan for ${where} too.`,
    };
  }

  const block = findings.filter((f) => f.action === "block");
  const top = (list: TfPlanFinding[]) => {
    const labels: string[] = [];
    for (const f of list) { const l = lower(TF_PLAN_RULES[f.rule].label); if (!labels.includes(l)) labels.push(l); if (labels.length === 2) break; }
    return labels.join("; ");
  };
  const toolWord = records.every((r) => r.facts.tool === "opentofu") ? "OpenTofu" : records.some((r) => r.facts.tool === "opentofu") ? "Terraform and OpenTofu" : "Terraform";
  const head = `${toolWord} plan${records.length > 1 ? `s for ${records.length} folders` : ""}: ${tfPlanCountsWords(counts)}.`;
  let verdict: TfPlanReport["verdict"]; let sentence: string;
  if (block.length) { verdict = "stop"; sentence = `${head} The policy says stop: ${top(block)}${block.length > 2 ? `, and ${block.length - 2} more` : ""}.`; }
  else if (findings.length) { verdict = "look"; sentence = `${head} Worth a look: ${top(findings)}${findings.length > 2 ? `, and ${findings.length - 2} more` : ""}.`; }
  else { verdict = "routine"; sentence = `${head} Nothing unusual found in what ${toolWord} says it will do.`; }
  if (plans.some((p) => p.stale)) sentence += " A plan is more than a day old, so it was made against older state; plan again before applying.";
  if (otherEnvironments.length) sentence += ` Plans for ${otherEnvironments.join(", ")} were left out.`;
  return { verdict, plans, otherEnvironments, counts, findings, resources, policy: { off: policy.off, changed: policy.changed }, sentence };
}
