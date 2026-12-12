/**
 * Reach: what one change touches, drawn before anyone approves it. The change sits on the left; six
 * lanes fan out to everything V19 has on record for it in that environment (hosted apps, customers,
 * secrets, flags, runners and servers, areas of code), and a row of beads underneath shows what
 * happened the last times this repository shipped there (incidents, rollbacks, failed health checks).
 *
 * Every node says where it comes from. "recorded" is a fact V19 stored (an app's live commit, a secret's
 * version, an incident on a release); "label" comes from a label someone set on the environment (tenant:acme);
 * "inferred" is a guess from file names (the code lane); "read" is V19 reading the change's own text (the Undo
 * check on its SQL migrations, lib/undoCheck/undoKernel.ts). The picture never mixes them up and never
 * claims more than its records: an empty lane says it found nothing, not that nothing is affected.
 *
 * Pure layout: no I/O and no clock. Drawn by reachRender.ts; ReachData is declared here so the desktop
 * app imports no server code. Each node and bead opens a close-up (rhCloseUp).
 */
import { commitsSentence, type ReachCommits } from "./commitList";
import { buildCloseUp, closeUpMoment, type CloseUp, type CloseUpFact, type CloseUpStepInput, type CloseUpTone } from "../closeUp/closeUp";
import { UNDO_KIND_LABEL, UNDO_VERDICT_LABEL, type UndoReport } from "../undoCheck/undoKernel";
import { KUBE_RULES, KUBE_VERDICT_LABEL, type KubeReviewReport } from "../kubeReview/kubeReviewRules";
import { DEP_RULES, DEP_VERDICT_LABEL, type DepReviewReport } from "../depReview/depReviewRules";
import { WF_RULES, WF_VERDICT_LABEL, type WfReviewReport } from "../workflowReview/workflowReviewRules";
import { DF_RULES, DF_VERDICT_LABEL, type DfReviewReport } from "../imageReview/imageReviewRules";
import { TF_RULES, TF_VERDICT_LABEL, type TfReviewReport } from "../tfReview/tfReviewRules";
import { TF_ACTION_WORD, TF_PLAN_NODE_LABEL, TF_PLAN_RULES, TF_PLAN_VERDICT_LABEL, tfPlanCountsWords, type TfPlanReport } from "../tfPlan/tfPlanRules";

export type ReachSource = "recorded" | "label" | "inferred" | "read";
/** secret_change / flag_change / change: a governed change V19 applies itself (no commit, no diff). */
export type ReachSubjectKind = "deploy" | "merge" | "bypass" | "agent_request" | "secret_change" | "flag_change" | "change" | "release_pause";
export const CHANGE_KINDS: ReadonlySet<ReachSubjectKind> = new Set<ReachSubjectKind>(["secret_change", "flag_change", "change"]);

export interface ReachData {
  subject: {
    kind: ReachSubjectKind; id: string;
    /** owner/name, or null when an agent request names no repository. */
    repository: string | null;
    /** Full commit the approval covers; null for agent requests. */
    commit: string | null;
    /** What the agent said it would do (agent requests, its own words), or what a governed change does. */
    summary?: string | null;
    /** The secret name, flag key or target a governed change acts on. */
    target?: string | null;
    requestedAt: string;
  };
  environment: { id: string; name: string; tier: string } | null;
  apps: Array<{ id: string; name: string; domains: string[]; instances: number; liveCommit: string | null; liveSince: string | null; server: string | null; gradual: boolean }>;
  /** From the environment's labels: tenant:, customer:, region:, ring:. */
  customers: Array<{ key: string; value: string }>;
  secrets: Array<{ name: string; version: number; shared: boolean; rotatedAt: string | null; rotateEveryDays: number | null; lastUsedAt: string | null; lastUsedBy: string | null; /** What this change does to it (secret changes only). */ changing?: string | null }>;
  /** Flags serving something other than off in this environment right now. */
  flags: Array<{ key: string; name: string; enabled: boolean; rolloutPercent: number; updatedAt: string; /** What this change does to it (flag changes only). */ changing?: string | null }>;
  runners: Array<{ kind: "server" | "tests"; name: string; state: string; at: string | null; detail: string | null }>;
  /** File-name reading of the diff from the live commit to the commit under review. */
  code: {
    state: "read" | "unavailable" | "not_applicable";
    base: string | null; files: number;
    areas: Array<{ area: string; files: number }>;
    rollback: "likely_clean" | "needs_plan" | null;
    /** Why the diff could not be read, in plain words. */
    note: string | null;
    /** Undo check: what Roll back would and would not undo, read from the migration SQL. Absent when no migration changed. */
    undo?: UndoReport;
    /** Kubernetes change review: what the manifests in the diff do to the cluster. Absent when no manifest changed. */
    kube?: KubeReviewReport;
    /** Dependency change review: what the lockfiles in the diff will install that they did not before. Absent when no lockfile changed. */
    deps?: DepReviewReport;
    /** Workflow change review: what the change gives its GitHub Actions workflows (token scopes, triggers, secrets). */
    workflows?: WfReviewReport;
    /** Dockerfile change review: what the change brings into its images (base images, root, secrets, downloads). */
    dockerfiles?: DfReviewReport;
    /** Terraform change review: what the change opens, makes public, unguards or removes, read from the files (no plan). */
    terraform?: TfReviewReport;
    /** Terraform plan review: what Terraform or OpenTofu itself says it will do, from the plan CI sent for this commit. Absent when CI sent none. */
    tfPlan?: TfPlanReport;
    /** The commits in the change, their authors and the ticket keys their messages name. Absent when the server did not list them. */
    commits?: ReachCommits;
    /** Reviews V19 tried to run and could not ("Dockerfile review"); said plainly so a missing node is never read as "nothing found". */
    reviewsFailed?: string[];
  };
  /** The last times this repository (or, for agent requests, this target) shipped to this environment, newest first. */
  history: Array<{
    id: string; commit: string | null; at: string; by: string | null;
    outcome: "clean" | "incident" | "rolled_back" | "failed" | "health_failed" | "running" | "unknown";
    incidents: Array<{ title: string; severity: string; reportedAt: string; resolvedAt: string | null; status: string }>;
    rolledBackAt: string | null;
    healthFailure: string | null;
    note: string | null;
  }>;
  /** SHA-256 over everything above, computed by the server; the approval records it. */
  digest: string;
  readAt: string;
}

export const RH_LANES = [
  { key: "apps", label: "Apps", empty: "No V19 Hosting app serves this here." },
  { key: "customers", label: "Customers", empty: "The environment has no tenant or region labels." },
  { key: "secrets", label: "Secrets", empty: "No V19 secret is handed to it here." },
  { key: "flags", label: "Flags", empty: "No V19 flag is on in this environment." },
  { key: "runners", label: "Runs on", empty: "No V19 server or runner on record." },
  { key: "code", label: "Code", empty: "" },
] as const;
export type RhLane = (typeof RH_LANES)[number]["key"];

export type RhTone = "none" | "ok" | "bad" | "wait";
export interface RhNode { id: string; lane: RhLane; label: string; source: ReachSource; tone: RhTone; x: number; y: number; w: number }
export interface RhRow { lane: RhLane; label: string; y: number; count: number; hidden: number; empty: string | null }
export interface RhBead { id: string; x: number; outcome: ReachData["history"][number]["outcome"]; label: string }
export interface RhDetail { title: string; kicker: string; tone: CloseUpTone; steps: CloseUpStepInput[]; facts: Array<CloseUpFact | null> }
export interface RhScene {
  width: number; height: number;
  origin: { x: number; y: number; title: string; sub: string };
  laneX: number; rows: RhRow[]; nodes: RhNode[];
  beads: RhBead[]; beadY: number;
  headline: string; sub: string; history: string;
  /** True when at least one node is a guess from file names. */
  hasInferred: boolean;
  /** True when the Undo check read the change's migrations. */
  hasRead: boolean;
  details: Record<string, RhDetail>;
}

const ROW = 40;
const CHAR = 6.7;
const PILL_PAD = 22;
const GAP = 8;
const MAX_PER_LANE = 8;
const AREA_WORD: Record<string, string> = {
  database_migration: "Database migration", ci_cd: "Pipelines", auth_security: "Sign-in and permissions", infrastructure: "Infrastructure",
  dependencies: "Dependencies", secrets_config: "Secrets and config", api_contract: "API contract", frontend: "Screens", tests: "Tests", docs: "Docs", application: "Application code",
};
const SENSITIVE_AREAS = new Set(["database_migration", "ci_cd", "auth_security", "infrastructure", "secrets_config", "api_contract"]);
const OUTCOME_WORD: Record<ReachData["history"][number]["outcome"], string> = {
  clean: "went out cleanly", incident: "had an incident", rolled_back: "was rolled back", failed: "failed to go out", health_failed: "failed its health check", running: "is going out now", unknown: "outcome not recorded",
};
const BAD = new Set(["incident", "rolled_back", "failed", "health_failed"]);
const SUBJECT_WORD: Record<ReachSubjectKind, string> = { deploy: "Deploy", merge: "Merge", bypass: "Emergency bypass", agent_request: "Agent request", secret_change: "Secret change", flag_change: "Flag change", change: "Governed change", release_pause: "Release waiting for a person" };
/** What one entry of the history row is: a release of code, or an earlier change to the same target. */
const thing = (data: Pick<ReachData, "subject">) => (CHANGE_KINDS.has(data.subject.kind) ? "change" : "release");

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
/** A generous estimate of 12px text: capitals, digits and wide marks take more room than lower case. */
const textWidth = (label: string) => [...label].reduce((w, ch) => w + (/[A-Z0-9%_@#MW]/.test(ch) ? 8.4 : /[il.,:'|!]/.test(ch) ? 3.6 : CHAR), 0);
const pillWidth = (label: string) => Math.round(textWidth(label) + PILL_PAD + 6);
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

type LaneItem = { id: string; label: string; source: ReachSource; tone: RhTone; detail: RhDetail };

function laneItems(data: ReachData, lane: RhLane): LaneItem[] {
  const env = data.environment?.name ?? "this environment";
  switch (lane) {
    case "apps": return data.apps.map((a) => ({
      id: `app:${a.id}`, label: a.name, source: "recorded", tone: "none",
      detail: {
        title: a.name, kicker: "App", tone: "none",
        steps: [{ at: a.liveSince, label: a.liveCommit ? `Running ${short(a.liveCommit)} in ${env}` : `Not running in ${env} yet`, by: "V19 Hosting" }, { at: data.subject.requestedAt, label: `This change asked to replace it`, tone: "wait" }],
        facts: [
          a.domains.length ? { label: "Addresses", value: a.domains.slice(0, 4).join(", ") } : null,
          { label: "Copies", value: String(a.instances) },
          a.server ? { label: "Server", value: a.server } : null,
          { label: "Rollout", value: a.gradual ? "Gradual: a share of traffic first" : "All traffic at once" },
          a.liveCommit && data.subject.commit ? { label: "From → to", value: `${short(a.liveCommit)} → ${short(data.subject.commit)}`, mono: true } : null,
          { label: "Source", value: "Recorded by V19 Hosting" },
        ],
      },
    }));
    case "customers": return data.customers.map((c) => ({
      id: `cust:${c.key}:${c.value}`, label: c.key === "tenant" || c.key === "customer" ? c.value : `${c.key} ${c.value}`, source: "label", tone: "none",
      detail: { title: c.value, kicker: c.key === "region" ? "Region" : c.key === "ring" ? "Ring" : "Customer", tone: "none", steps: [], facts: [{ label: "Why it is here", value: `${env} is labelled ${c.key}:${c.value}. Everyone ${env} serves is reached.` }, { label: "Source", value: "A label set on the environment, not a list of accounts" }] },
    }));
    case "secrets": return data.secrets.map((s) => {
      const overdue = s.rotateEveryDays !== null && s.rotatedAt !== null && Date.parse(data.readAt) - Date.parse(s.rotatedAt) > s.rotateEveryDays * 86_400_000;
      return {
        id: `secret:${s.name}`, label: s.name, source: "recorded", tone: s.changing || overdue ? "wait" : "none",
        detail: {
          title: s.name, kicker: s.changing ? "Secret this change sets" : "Secret", tone: s.changing || overdue ? "wait" : "none",
          steps: [...(s.version > 0 ? [{ at: s.rotatedAt, label: `Version ${s.version} set` }] : []), ...(s.lastUsedAt ? [{ at: s.lastUsedAt, label: "Last handed to a workload", by: s.lastUsedBy ?? undefined }] : []), ...(s.changing ? [{ at: data.subject.requestedAt, label: s.changing, tone: "wait" as const }] : [])],
          facts: [
            s.changing ? { label: "This change", value: s.changing } : null,
            { label: "Scope", value: s.shared ? "Shared by every environment" : `Only ${env}` },
            { label: "Version", value: s.version > 0 ? String(s.version) : "None yet: this change creates it" },
            s.rotateEveryDays !== null ? { label: "Rotate every", value: `${s.rotateEveryDays} days${overdue ? " (overdue)" : ""}` } : null,
            { label: "Value", value: "Never shown. V19 records names and versions only." },
          ],
        },
      };
    });
    case "flags": return data.flags.map((f) => ({
      id: `flag:${f.key}`, label: f.enabled && f.rolloutPercent > 0 && f.rolloutPercent < 100 ? `${f.key} ${f.rolloutPercent}%` : f.key, source: "recorded", tone: f.changing ? "wait" : "none",
      detail: {
        title: f.name || f.key, kicker: f.changing ? "Flag this change sets" : "Flag", tone: f.changing ? "wait" : "none",
        steps: [{ at: f.updatedAt, label: f.enabled ? `On in ${env}${f.rolloutPercent < 100 ? ` for ${f.rolloutPercent}%` : ""}` : `Off in ${env}` }, ...(f.changing ? [{ at: data.subject.requestedAt, label: f.changing, tone: "wait" as const }] : [])],
        facts: [
          { label: "Key", value: f.key, mono: true },
          f.changing ? { label: "This change", value: f.changing } : { label: "Why it is here", value: "It serves something in this environment now. Whether this change reads it is not known." },
          { label: "Source", value: "Recorded by V19 Flags" },
        ],
      },
    }));
    case "runners": return data.runners.map((r, i) => ({
      id: `run:${i}:${r.name}`, label: r.name, source: "recorded", tone: r.kind === "tests" ? (r.state === "succeeded" ? "ok" : r.state === "failed" || r.state === "timed_out" ? "bad" : "none") : "none",
      detail: {
        title: r.name, kicker: r.kind === "tests" ? "Tests on a V19 Runner" : "Server", tone: r.kind === "tests" && r.state === "succeeded" ? "ok" : r.kind === "tests" && (r.state === "failed" || r.state === "timed_out") ? "bad" : "none",
        steps: r.at ? [{ at: r.at, label: r.kind === "tests" ? `Tests ${r.state} for this commit` : `Last seen ${r.state}` }] : [],
        facts: [r.detail ? { label: "Detail", value: r.detail } : null, { label: "Source", value: r.kind === "tests" ? "Recorded by V19 Runner" : "Recorded by V19 Hosting" }],
      },
    }));
    case "code": return [...(data.code.state === "read" && data.code.commits?.total ? [commitsItem(data, data.code.commits)] : []), ...(data.code.tfPlan ? [tfPlanItem(data, data.code.tfPlan)] : []), ...(data.code.state === "read" ? [...(data.code.kube ? [kubeItem(data, data.code.kube)] : []), ...(data.code.deps ? [depsItem(data, data.code.deps)] : []), ...(data.code.workflows ? [workflowsItem(data, data.code.workflows)] : []), ...(data.code.dockerfiles ? [dockerfilesItem(data, data.code.dockerfiles)] : []), ...(data.code.terraform ? [terraformItem(data, data.code.terraform)] : []), ...(data.code.undo ? [undoItem(data, data.code.undo)] : []), ...data.code.areas.filter((a) => a.area !== "tests" && a.area !== "docs" && !(a.area === "dependencies" && data.code.deps && data.code.deps.verdict !== "not_checked") && !(a.area === "ci_cd" && workflowsCover(data.code.workflows, a.files))).map((a): LaneItem => ({
      id: `code:${a.area}`, label: AREA_WORD[a.area] ?? a.area, source: "inferred", tone: SENSITIVE_AREAS.has(a.area) ? "wait" : "none",
      detail: {
        title: AREA_WORD[a.area] ?? a.area, kicker: "Code, inferred", tone: SENSITIVE_AREAS.has(a.area) ? "wait" : "none", steps: [],
        facts: [
          { label: "Files", value: plural(a.files, "file") },
          { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
          { label: "How V19 knows", value: "A guess from file names only. V19 did not read the code or run it." },
        ],
      },
    }))] : [])];
  }
}

/** What is in the change: its commits (newest first), who wrote them and the tickets their messages name. */
function commitsItem(data: ReachData, c: ReachCommits): LaneItem {
  const steps: CloseUpStepInput[] = c.shown.map((x) => ({ at: x.at, label: x.title || x.sha.slice(0, 7), note: `${x.sha.slice(0, 7)}${x.author ? ` by ${x.author}` : ""}` }));
  if (c.total > c.shown.length) steps.push({ at: null, label: `${c.total - c.shown.length} more not shown` });
  return {
    id: "code:commits", label: `${c.total} ${c.total === 1 ? "commit" : "commits"}`, source: "read", tone: "none",
    detail: {
      title: "What is in it", kicker: "Commits since the live commit", tone: "none", steps,
      facts: [
        { label: "In short", value: commitsSentence(c) },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        c.tickets.length ? { label: "Tickets named", value: c.tickets.join(", ") } : null,
        { label: "How V19 knows", value: "From the commit list between the two commits. Ticket keys are taken from the commit messages as written; V19 did not open the tickets." },
      ],
    },
  };
}

const REVIEW_WORD: Record<string, string> = { stop: "policy says stop", look: "worth a look", routine: "nothing unusual found", not_checked: "not checked" };
const listWords = (items: readonly string[]) => items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const TF_TONE: Record<TfReviewReport["verdict"], RhTone> = { stop: "bad", look: "wait", routine: "ok", not_checked: "wait" };

/** The Terraform change review as a node in the code lane: its verdict, each finding with the fix, the block counts and what was not read. */
function terraformItem(data: ReachData, tf: TfReviewReport): LaneItem {
  const tone = TF_TONE[tf.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = tf.findings.slice(0, 8).map((f) => ({
    at: null, label: `${TF_RULES[f.rule].label}${f.action === "block" ? " (policy: stop)" : ""}`, note: `${f.why} ${f.fix} (${f.file.split("/").slice(-2).join("/")})`,
    tone: f.action === "block" ? "bad" as const : "wait" as const,
  }));
  if (tf.findings.length > 8) steps.push({ at: null, label: `${tf.findings.length - 8} more not shown` });
  const b = tf.blocks;
  return {
    id: "code:terraform", label: TF_VERDICT_LABEL[tf.verdict], source: "read", tone,
    detail: {
      title: TF_VERDICT_LABEL[tf.verdict], kicker: "Terraform change review", tone: closeTone, steps,
      facts: [
        { label: "In short", value: tf.sentence },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        b.added || b.changed || b.removed ? { label: "In the files", value: `${plural(b.added, "resource or module")} added, ${b.changed} changed, ${b.removed} removed. Counted in the files, not from a plan.` } : null,
        tf.policy.off.length || tf.policy.changed.length ? { label: "Environment policy", value: [tf.policy.off.length ? `off: ${tf.policy.off.join(", ")}` : null, ...tf.policy.changed.map((c) => `${c.rule}: ${c.action}`)].filter(Boolean).join("; ") } : null,
        ...tf.files.filter((f) => f.note && f.state === "not_checked").slice(0, 4).map((f) => ({ label: f.path.split("/").pop() as string, value: f.note as string })),
        { label: "How V19 knows", value: "It read the Terraform files at both commits and compared them block by block. It ran no plan, so it cannot say what Terraform will really create, change or destroy. It did not open modules or follow variables, and it never copies a secret's value." },
      ],
    },
  };
}

const TF_PLAN_TONE: Record<TfPlanReport["verdict"], RhTone> = { stop: "bad", look: "wait", routine: "ok", not_checked: "wait" };

/** The Terraform plan review as a node in the code lane: what Terraform says it will do here, each finding with the fix, and how old the plan is. */
function tfPlanItem(data: ReachData, plan: TfPlanReport): LaneItem {
  const tone = TF_PLAN_TONE[plan.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = plan.findings.slice(0, 8).map((f) => ({
    at: null, label: `${TF_PLAN_RULES[f.rule].label}${f.action === "block" ? " (policy: stop)" : ""}`, note: `${f.why} ${f.fix}${plan.plans.length > 1 ? ` (${f.plan})` : ""}`,
    tone: f.action === "block" ? "bad" as const : "wait" as const,
  }));
  if (plan.findings.length > 8) steps.push({ at: null, label: `${plan.findings.length - 8} more not shown` });
  const gone = plan.resources.filter((r) => r.action === "delete" || r.action === "replace").slice(0, 6);
  return {
    id: "code:tfplan", label: TF_PLAN_NODE_LABEL[plan.verdict], source: "read", tone,
    detail: {
      title: TF_PLAN_VERDICT_LABEL[plan.verdict], kicker: "Terraform plan review", tone: closeTone, steps,
      facts: [
        { label: "In short", value: plan.sentence },
        ...plan.plans.slice(0, 4).map((p) => ({ label: `${p.root}${p.workspace ? ` (${p.workspace})` : ""}`, value: `${tfPlanCountsWords(p.counts)}. ${p.tool === "opentofu" ? "OpenTofu" : "Terraform"}${p.toolVersion ? ` ${p.toolVersion}` : ""}, sent ${p.receivedAt.slice(0, 16).replace("T", " ")} UTC${p.stale ? ", more than a day ago" : ""}${p.errored ? ", stopped on an error" : !p.complete ? ", not complete" : ""}.` })),
        gone.length ? { label: "Destroyed or replaced", value: gone.map((r) => `${r.address} (${TF_ACTION_WORD[r.action]}${r.replaceBecause.length ? `: ${r.replaceBecause.slice(0, 3).join(", ")} forces it` : ""})`).join("; ") } : null,
        { label: "Commit", value: short(data.subject.commit), mono: true },
        plan.policy.off.length || plan.policy.changed.length ? { label: "Environment policy", value: [plan.policy.off.length ? `off: ${plan.policy.off.join(", ")}` : null, ...plan.policy.changed.map((c) => `${c.rule}: ${c.action}`)].filter(Boolean).join("; ") } : null,
        { label: "How V19 knows", value: "Your CI ran the plan for this commit and sent what Terraform printed with terraform show -json. V19 did not run Terraform and cannot prove CI planned exactly this commit; it kept the addresses, actions and changed attribute names, never a value, and never read what Terraform marks sensitive." },
      ],
    },
  };
}

const UNDO_TONE: Record<UndoReport["verdict"], RhTone> = { old_code_breaks: "bad", data_stays_changed: "wait", old_writes_may_fail: "wait", unclear: "wait", not_checked: "wait", additive: "ok" };

/** The Undo check as a node in the code lane: its verdict, each finding with its line and the safer way, and what was not read. */
function undoItem(data: ReachData, undo: UndoReport): LaneItem {
  const tone = UNDO_TONE[undo.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = undo.findings.slice(0, 8).map((f) => ({
    at: null, label: `${UNDO_KIND_LABEL[f.kind]}${f.object ? `: ${f.object}` : ""}`, note: `${f.why}${f.saferWay ? ` Safer: ${f.saferWay}` : ""} (${f.file.split("/").slice(-2).join("/")}, line ${f.line})`,
    tone: f.kind === "destroys" || f.kind === "renames" ? "bad" as const : "wait" as const,
  }));
  if (undo.findings.length > 8) steps.push({ at: null, label: `${undo.findings.length - 8} more not shown` });
  return {
    id: "code:undo", label: UNDO_VERDICT_LABEL[undo.verdict], source: "read", tone,
    detail: {
      title: UNDO_VERDICT_LABEL[undo.verdict], kicker: "Undo check", tone: closeTone, steps,
      facts: [
        { label: "In short", value: undo.sentence },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        { label: "Read", value: `${plural(undo.files.filter((f) => f.state === "read").length, "migration file")}, ${plural(Object.values(undo.counts).reduce((a, b) => a + b, 0), "statement")}` },
        ...undo.files.filter((f) => f.note).slice(0, 4).map((f) => ({ label: f.path.split("/").slice(-2).join("/"), value: f.note as string })),
        { label: "How V19 knows", value: "It read the SQL text the release adds, statement by statement. It did not run it or look at the older code." },
      ],
    },
  };
}

const KUBE_TONE: Record<KubeReviewReport["verdict"], RhTone> = { stop: "bad", look: "wait", routine: "ok", not_checked: "wait" };

/** The Kubernetes change review as a node in the code lane: its verdict, each finding with the object and the fix, and what was not read. */
function kubeItem(data: ReachData, kube: KubeReviewReport): LaneItem {
  const tone = KUBE_TONE[kube.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = kube.findings.slice(0, 8).map((f) => ({
    at: null, label: `${KUBE_RULES[f.rule].label}${f.action === "block" ? " (policy: stop)" : ""}`, note: `${f.why} ${f.fix} (${f.file.split("/").slice(-2).join("/")})`,
    tone: f.action === "block" ? "bad" as const : "wait" as const,
  }));
  if (kube.findings.length > 8) steps.push({ at: null, label: `${kube.findings.length - 8} more not shown` });
  const objects = kube.objects.slice(0, 6).map((o) => `${o.change} ${o.kind} ${o.namespace ? `${o.namespace}/` : ""}${o.name}`).join(", ");
  return {
    id: "code:kube", label: KUBE_VERDICT_LABEL[kube.verdict], source: "read", tone,
    detail: {
      title: KUBE_VERDICT_LABEL[kube.verdict], kicker: "Kubernetes change review", tone: closeTone, steps,
      facts: [
        { label: "In short", value: kube.sentence },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        objects ? { label: "Objects", value: `${objects}${kube.objects.length > 6 ? `, and ${kube.objects.length - 6} more` : ""}` } : null,
        kube.policy.off.length || kube.policy.changed.length || kube.policy.registries.length ? { label: "Environment policy", value: [kube.policy.off.length ? `off: ${kube.policy.off.join(", ")}` : null, ...kube.policy.changed.map((c) => `${c.rule}: ${c.action}`), kube.policy.registries.length ? `registries: ${kube.policy.registries.join(", ")}` : null].filter(Boolean).join("; ") } : null,
        ...kube.files.filter((f) => f.note).slice(0, 4).map((f) => ({ label: f.path.split("/").slice(-2).join("/"), value: f.note as string })),
        { label: "How V19 knows", value: "It read the manifests at both commits and compared them object by object. It did not apply or render them, and never read secret values." },
      ],
    },
  };
}

const DEP_TONE: Record<DepReviewReport["verdict"], RhTone> = { stop: "bad", look: "wait", routine: "ok", not_checked: "wait" };
const CHANGE_WORD: Record<DepReviewReport["changes"][number]["change"], string> = { added: "new", removed: "removed", upgraded: "up", downgraded: "down", changed: "changed" };

/** The dependency change review as a node in the code lane: its verdict, each finding with the package and the fix, the version changes and what was not read. */
function depsItem(data: ReachData, deps: DepReviewReport): LaneItem {
  const tone = DEP_TONE[deps.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = deps.findings.slice(0, 8).map((f) => ({
    at: null, label: `${DEP_RULES[f.rule].label}${f.action === "block" ? " (policy: stop)" : ""}`, note: `${f.why} ${f.fix} (${f.file.split("/").slice(-2).join("/")})`,
    tone: f.action === "block" ? "bad" as const : "wait" as const,
  }));
  if (deps.findings.length > 8) steps.push({ at: null, label: `${deps.findings.length - 8} more not shown` });
  const total = deps.counts.added + deps.counts.removed + deps.counts.upgraded + deps.counts.downgraded;
  const listed = deps.changes.slice(0, 8)
    .map((c) => `${c.name} ${c.from && c.to ? `${c.from} → ${c.to}` : c.to ?? c.from} (${CHANGE_WORD[c.change]}${c.direct ? ", direct" : ""})`).join(", ");
  const read = deps.files.filter((f) => f.state === "read");
  return {
    id: "code:deps", label: DEP_VERDICT_LABEL[deps.verdict], source: "read", tone,
    detail: {
      title: DEP_VERDICT_LABEL[deps.verdict], kicker: "Dependency change review", tone: closeTone, steps,
      facts: [
        { label: "In short", value: deps.sentence },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        listed ? { label: "Versions", value: `${listed}${total > 8 ? `, and ${total - 8} more` : ""}` } : null,
        read.length ? { label: "Read", value: read.map((f) => `${f.path.split("/").slice(-2).join("/")} (${f.packages} packages)`).join(", ") } : null,
        deps.policy.off.length || deps.policy.changed.length || deps.policy.registries.length ? { label: "Environment policy", value: [deps.policy.off.length ? `off: ${deps.policy.off.join(", ")}` : null, ...deps.policy.changed.map((c) => `${c.rule}: ${c.action}`), deps.policy.registries.length ? `registries: ${deps.policy.registries.join(", ")}` : null].filter(Boolean).join("; ") } : null,
        ...deps.files.filter((f) => f.note).slice(0, 4).map((f) => ({ label: f.path.split("/").slice(-2).join("/"), value: f.note as string })),
        { label: "How V19 knows", value: "It read the lockfiles at both commits and compared them package by package. It installed nothing, looked nothing up and did not check for known vulnerabilities." },
      ],
    },
  };
}

const WF_TONE: Record<WfReviewReport["verdict"], RhTone> = { stop: "bad", look: "wait", routine: "ok", not_checked: "wait" };

/** The inferred "Pipelines" area is left out when the workflow review read every pipeline file it counted. */
function workflowsCover(wf: WfReviewReport | undefined, files: number): boolean {
  return !!wf && wf.verdict !== "not_checked" && wf.files.filter((f) => f.state === "read").length >= files;
}

/** The workflow change review as a node in the code lane: its verdict, each finding with the job and the fix, and what was not read. */
function workflowsItem(data: ReachData, wf: WfReviewReport): LaneItem {
  const tone = WF_TONE[wf.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = wf.findings.slice(0, 8).map((f) => ({
    at: null, label: `${WF_RULES[f.rule].label}${f.action === "block" ? " (policy: stop)" : ""}`, note: `${f.why} ${f.fix} (${f.file.split("/").pop()})`,
    tone: f.action === "block" ? "bad" as const : "wait" as const,
  }));
  if (wf.findings.length > 8) steps.push({ at: null, label: `${wf.findings.length - 8} more not shown` });
  const read = wf.files.filter((f) => f.state === "read");
  return {
    id: "code:workflows", label: WF_VERDICT_LABEL[wf.verdict], source: "read", tone,
    detail: {
      title: WF_VERDICT_LABEL[wf.verdict], kicker: "Workflow change review", tone: closeTone, steps,
      facts: [
        { label: "In short", value: wf.sentence },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        wf.gained.length ? { label: "Token gains", value: wf.gained.slice(0, 8).join(", ") + (wf.gained.length > 8 ? `, and ${wf.gained.length - 8} more` : "") } : null,
        wf.newSecrets.length ? { label: "New secrets read", value: wf.newSecrets.slice(0, 8).join(", ") } : null,
        read.length ? { label: "Read", value: read.map((f) => `${f.path.split("/").pop()} (${f.change}${f.change === "removed" ? "" : `, ${plural(f.jobs, "job")}`})`).join(", ") } : null,
        wf.policy.off.length || wf.policy.changed.length ? { label: "Environment policy", value: [wf.policy.off.length ? `off: ${wf.policy.off.join(", ")}` : null, ...wf.policy.changed.map((c) => `${c.rule}: ${c.action}`)].filter(Boolean).join("; ") } : null,
        ...wf.files.filter((f) => f.note).slice(0, 4).map((f) => ({ label: f.path.split("/").pop() as string, value: f.note as string })),
        { label: "How V19 knows", value: "It read the workflow files at both commits and compared them job by job. It ran nothing, did not read the actions' own code and cannot see the repository's default token setting." },
      ],
    },
  };
}

const DF_TONE: Record<DfReviewReport["verdict"], RhTone> = { stop: "bad", look: "wait", routine: "ok", not_checked: "wait" };
const DF_USER_WORDS = { root: "root", non_root: "its own user", not_set: "the base image's user (not set here)" } as const;

/** The Dockerfile change review as a node in the code lane: its verdict, each finding with the fix, base images that moved, and what was not read. */
function dockerfilesItem(data: ReachData, df: DfReviewReport): LaneItem {
  const tone = DF_TONE[df.verdict];
  const closeTone: CloseUpTone = tone === "bad" ? "bad" : tone === "ok" ? "ok" : "wait";
  const steps: CloseUpStepInput[] = df.findings.slice(0, 8).map((f) => ({
    at: null, label: `${DF_RULES[f.rule].label}${f.action === "block" ? " (policy: stop)" : ""}`, note: `${f.why} ${f.fix}${f.stage ? ` (${f.stage})` : ""}`,
    tone: f.action === "block" ? "bad" as const : "wait" as const,
  }));
  if (df.findings.length > 8) steps.push({ at: null, label: `${df.findings.length - 8} more not shown` });
  const read = df.files.filter((f) => f.state === "read" && f.change !== "removed");
  return {
    id: "code:dockerfiles", label: DF_VERDICT_LABEL[df.verdict], source: "read", tone,
    detail: {
      title: DF_VERDICT_LABEL[df.verdict], kicker: "Dockerfile change review", tone: closeTone, steps,
      facts: [
        { label: "In short", value: df.sentence },
        { label: "Compared", value: `${short(data.code.base)} → ${short(data.subject.commit)}`, mono: true },
        df.bases.length ? { label: "Base images", value: df.bases.slice(0, 6).map((b) => `${b.from ?? "none"} → ${b.to ?? "removed"}`).join("; ") + (df.bases.length > 6 ? `, and ${df.bases.length - 6} more` : ""), mono: true } : null,
        read.length ? { label: "Runs as", value: read.map((f) => `${f.path.split("/").pop()}: ${f.user ? DF_USER_WORDS[f.user] : "not known"}`).join(", ") } : null,
        df.policy.off.length || df.policy.changed.length ? { label: "Environment policy", value: [df.policy.off.length ? `off: ${df.policy.off.join(", ")}` : null, ...df.policy.changed.map((c) => `${c.rule}: ${c.action}`)].filter(Boolean).join("; ") } : null,
        ...df.files.filter((f) => f.note).slice(0, 4).map((f) => ({ label: f.path.split("/").pop() as string, value: f.note as string })),
        { label: "How V19 knows", value: "It read the Dockerfiles at both commits and compared them line by line. It built nothing, did not look inside the base images and never copies a secret's value." },
      ],
    },
  };
}

export function buildReach(input: { data: ReachData; width: number }): RhScene {
  const { data } = input;
  const width = Math.max(520, Math.round(input.width));
  const originW = Math.min(200, Math.round(width * 0.26));
  const laneX = originW + 56;
  const labelW = 84;
  const nodesX = laneX + labelW;
  const rows: RhRow[] = []; const nodes: RhNode[] = []; const details: Record<string, RhDetail> = {};
  let y = 28;
  for (const lane of RH_LANES) {
    const items = laneItems(data, lane.key);
    let x = nodesX; let shown = 0;
    for (const item of items.slice(0, MAX_PER_LANE)) {
      const label = clip(item.label, 28); const w = pillWidth(label);
      if (x + w > width - 52 && shown > 0) break;
      nodes.push({ id: item.id, lane: lane.key, label, source: item.source, tone: item.tone, x, y, w });
      details[item.id] = item.detail;
      x += w + GAP; shown += 1;
    }
    const empty = lane.key === "code"
      ? data.code.state === "read" ? (shown === 0 ? (data.code.files > 0 ? "Only tests and docs changed." : "No file changed since the live commit.") : null)
        : data.code.state === "not_applicable" ? data.code.note ?? "No commit to compare." : data.code.note ?? "The diff could not be read."
      : shown === 0 ? lane.empty : null;
    rows.push({ lane: lane.key, label: lane.label, y, count: items.length, hidden: items.length - shown, empty });
    y += ROW;
  }
  const originY = 28 + ((RH_LANES.length - 1) * ROW) / 2;
  const beadY = y + 22;
  const beads: RhBead[] = [];
  const history = data.history.slice(0, 12);
  // Newest on the right, so the row reads like time.
  history.slice().reverse().forEach((h, i) => {
    const id = `ship:${h.id}`;
    beads.push({ id, x: nodesX + i * 30, outcome: h.outcome, label: `${day(h.at)} ${OUTCOME_WORD[h.outcome]}` });
    details[id] = historyDetail(data, h);
  });
  const height = beadY + 30;

  const env = data.environment?.name ?? "an environment";
  const parts = [
    data.apps.length ? plural(data.apps.length, "app") : null,
    data.customers.filter((c) => c.key === "tenant" || c.key === "customer").length ? plural(data.customers.filter((c) => c.key === "tenant" || c.key === "customer").length, "customer") : null,
    data.secrets.length ? plural(data.secrets.length, "secret") : null,
    data.flags.length ? plural(data.flags.length, data.flags.every((f) => f.enabled) ? "live flag" : "flag") : null,
  ].filter(Boolean) as string[];
  const headline = parts.length ? `Reaches ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]} in ${env}` : `Nothing on record in ${env} is tied to this yet`;
  const sensitive = data.code.state === "read" ? data.code.areas.filter((a) => SENSITIVE_AREAS.has(a.area)).map((a) => (AREA_WORD[a.area] ?? a.area).toLowerCase()) : [];
  const sub = data.code.state === "read"
    ? `${plural(data.code.files, "file")} changed since ${short(data.code.base)}${sensitive.length ? `, touching ${sensitive.join(", ")}` : ""}.${data.code.kube && data.code.kube.verdict !== "routine" ? ` ${data.code.kube.sentence}` : ""}${data.code.deps && (data.code.deps.verdict === "stop" || data.code.deps.verdict === "look") ? ` ${data.code.deps.sentence}` : ""}${data.code.workflows && (data.code.workflows.verdict === "stop" || data.code.workflows.verdict === "look") ? ` ${data.code.workflows.sentence}` : ""}${data.code.dockerfiles && (data.code.dockerfiles.verdict === "stop" || data.code.dockerfiles.verdict === "look") ? ` ${data.code.dockerfiles.sentence}` : ""}${data.code.terraform && (data.code.terraform.verdict === "stop" || data.code.terraform.verdict === "look") ? ` ${data.code.terraform.sentence}` : ""}${data.code.tfPlan && data.code.tfPlan.verdict !== "routine" ? ` ${data.code.tfPlan.sentence}` : ""}${data.code.undo ? ` ${data.code.undo.sentence}` : data.code.rollback === "needs_plan" ? " A clean rollback may not be possible." : ""}${data.code.reviewsFailed?.length ? ` V19 could not run the ${listWords(data.code.reviewsFailed)} this time; check ${data.code.reviewsFailed.length === 1 ? "that part" : "those parts"} by hand.` : ""}`
    : data.subject.kind === "agent_request" ? `The agent's own words: ${clip(data.subject.summary ?? "", 140)}`
      : CHANGE_KINDS.has(data.subject.kind) && data.subject.summary ? `What changes: ${clip(data.subject.summary, 160)}` : data.code.note ?? "";
  const bad = history.filter((h) => BAD.has(h.outcome));
  const historyLine = history.length === 0
    ? "First time on record here."
    : `Last ${plural(history.length, "time", "times")} here: ${bad.length === 0 ? "none went wrong" : [
      history.filter((h) => h.outcome === "incident").length ? plural(history.filter((h) => h.outcome === "incident").length, "incident") : null,
      history.filter((h) => h.outcome === "rolled_back").length ? plural(history.filter((h) => h.outcome === "rolled_back").length, "rollback") : null,
      history.filter((h) => h.outcome === "health_failed").length ? plural(history.filter((h) => h.outcome === "health_failed").length, "failed health check") : null,
      history.filter((h) => h.outcome === "failed").length ? plural(history.filter((h) => h.outcome === "failed").length, "failed rollout") : null,
    ].filter(Boolean).join(", ")}.`;
  const title = data.subject.repository ? clip(data.subject.repository.replace(/^(github|forgejo):/, "").split("/").pop() ?? data.subject.repository, 22) : data.subject.target ? clip(data.subject.target, 22) : "Agent request";
  return {
    width, height,
    origin: { x: 0, y: originY, title, sub: `${SUBJECT_WORD[data.subject.kind]}${data.subject.commit ? ` · ${short(data.subject.commit)}` : ""}` },
    laneX, rows, nodes, beads, beadY,
    headline, sub, history: historyLine,
    hasInferred: nodes.some((n) => n.source === "inferred"),
    hasRead: nodes.some((n) => n.source === "read"),
    details,
  };
}

function historyDetail(data: ReachData, h: ReachData["history"][number]): RhDetail {
  const change = thing(data) === "change";
  const steps: CloseUpStepInput[] = [{ at: h.at, label: change ? "Applied" : h.commit ? `Shipped ${short(h.commit)}` : "Shipped", by: h.by ?? undefined }];
  for (const i of h.incidents) {
    steps.push({ at: i.reportedAt, label: `Incident: ${i.title}`, note: `Severity ${i.severity}`, tone: "bad" });
    if (i.resolvedAt) steps.push({ at: i.resolvedAt, label: "Incident resolved", tone: "ok" });
  }
  if (h.rolledBackAt) steps.push({ at: h.rolledBackAt, label: "Rolled back", tone: "bad" });
  if (h.healthFailure) steps.push({ at: null, label: `Health check failed: ${h.healthFailure}`, tone: "bad" });
  return {
    title: `${short(h.commit) || (change ? "An earlier change" : "A release")} ${OUTCOME_WORD[h.outcome]}`, kicker: "Last time", tone: BAD.has(h.outcome) ? "bad" : h.outcome === "clean" ? "ok" : "none", steps,
    facts: [
      data.environment ? { label: "Environment", value: data.environment.name } : null,
      h.note ? { label: "Note", value: h.note } : null,
      { label: "Source", value: change ? "Recorded by V19 (governed changes to the same target here)" : "Recorded by V19 (rollouts, incidents on releases, Watch)" },
    ],
  };
}

export function rhCloseUp(scene: RhScene, id: string, now: Date, timeZone?: string): CloseUp | null {
  const d = scene.details[id];
  if (!d) return null;
  return buildCloseUp({ id, title: d.title, kicker: d.kicker, tone: d.tone, steps: d.steps, facts: d.facts, now, timeZone });
}

/** One sentence for an approval's evidence line: "Reach recorded with an approval · Wed 9 Dec, 14:40:12 · 3f2a1c9e, the picture the approver saw". */
export function reachEvidenceLine(record: { recordedAt: string; digest: string; decision: string; seen: "same" | "changed" | "not_opened" }, timeZone?: string): string {
  const seen = record.seen === "same" ? "the picture the approver saw" : record.seen === "changed" ? "it changed after they looked; the newer one was kept" : "they did not open the picture";
  return `Reach recorded with ${record.decision === "reject" ? "a rejection" : "an approval"} · ${closeUpMoment(record.recordedAt, timeZone)} · ${record.digest.slice(0, 8)}, ${seen}`;
}

/**
 * The approval row's one line, read before anyone opens the picture: where the change lands and what the
 * last times there did. `tone` puts the eye on the risky ones: "bad" when the last release here went wrong
 * or an incident from one is still open, "wait" when an earlier one went wrong or the diff may not roll back
 * cleanly, "ok" when the record is clean, "none" when there is no record yet. Built from the same data
 * as the picture (code may be left out for speed: then nothing is said about it).
 */
export interface ReachGlance { headline: string; history: string; tone: "bad" | "wait" | "ok" | "none"; why: string | null }

export function reachGlance(data: Omit<ReachData, "digest" | "readAt"> & Partial<Pick<ReachData, "digest" | "readAt">>): ReachGlance {
  const scene = buildReach({ data: { ...data, digest: data.digest ?? "", readAt: data.readAt ?? "" }, width: 760 });
  const last = data.history[0];
  const open = data.history.flatMap((h) => h.incidents).filter((i) => !i.resolvedAt && i.status !== "resolved" && i.status !== "closed");
  const anyBad = data.history.some((h) => BAD.has(h.outcome));
  if (open.length) return { headline: scene.headline, history: scene.history, tone: "bad", why: `An incident from an earlier ${thing(data)} here is still open: ${clip(open[0].title, 80)}.` };
  if (last && BAD.has(last.outcome)) return { headline: scene.headline, history: scene.history, tone: "bad", why: `The last ${thing(data)} here ${OUTCOME_WORD[last.outcome]}.` };
  if (data.code.state === "read" && data.code.rollback === "needs_plan") return { headline: scene.headline, history: scene.history, tone: "wait", why: "A clean rollback may not be possible." };
  if (anyBad) return { headline: scene.headline, history: scene.history, tone: "wait", why: null };
  return { headline: scene.headline, history: scene.history, tone: data.history.length ? "ok" : "none", why: null };
}

/**
 * What changed between the picture someone opened and the one V19 reads now, in plain words, newest facts
 * first, at most `max`. Says "Some details changed" when the digests differ but no listed fact did.
 */
export function reachChanges(before: ReachData, after: ReachData, max = 4): string[] {
  if (before.digest === after.digest) return [];
  const out: string[] = [];
  if (before.subject.commit && after.subject.commit && before.subject.commit !== after.subject.commit) out.push(`The commit under review is now ${short(after.subject.commit)}, not ${short(before.subject.commit)}.`);
  const pastIds = new Set(before.history.map((h) => h.id));
  const fresh = after.history.filter((h) => !pastIds.has(h.id));
  const noun = thing(after);
  if (fresh.length) out.push(`${fresh.length === 1 ? `A ${noun}` : `${fresh.length} ${noun}s`} went out here since you looked${BAD.has(fresh[0].outcome) ? `, and the newest ${OUTCOME_WORD[fresh[0].outcome]}` : ""}.`);
  for (const h of after.history) {
    const was = before.history.find((x) => x.id === h.id);
    if (!was) continue;
    const newIncident = h.incidents.find((i) => !was.incidents.some((j) => j.reportedAt === i.reportedAt && j.title === i.title));
    if (newIncident) out.push(`A new incident on ${h.commit ? short(h.commit) : `an earlier ${noun}`}: ${clip(newIncident.title, 80)}.`);
    else if (was.outcome !== h.outcome) out.push(`${h.commit ? short(h.commit) : `An earlier ${noun}`} now ${OUTCOME_WORD[h.outcome]}.`);
  }
  for (const app of after.apps) {
    const was = before.apps.find((a) => a.id === app.id);
    if (!was) out.push(`${app.name} now serves this environment.`);
    else if (was.liveCommit !== app.liveCommit && app.liveCommit) out.push(`${app.name} is now running ${short(app.liveCommit)}${was.liveCommit ? ` instead of ${short(was.liveCommit)}` : ""}.`);
  }
  for (const app of before.apps) if (!after.apps.some((a) => a.id === app.id)) out.push(`${app.name} no longer serves this environment.`);
  for (const s of after.secrets) {
    const was = before.secrets.find((x) => x.name === s.name);
    if (!was) out.push(`Secret ${s.name} is now handed to it (v${s.version}).`);
    else if (was.version !== s.version) out.push(`Secret ${s.name} moved from v${was.version} to v${s.version}.`);
  }
  for (const f of after.flags) {
    const was = before.flags.find((x) => x.key === f.key);
    if (!was) out.push(`Flag ${f.name} turned on here.`);
    else if (was.rolloutPercent !== f.rolloutPercent) out.push(`Flag ${f.name} now reaches ${f.rolloutPercent}%.`);
  }
  for (const f of before.flags) if (!after.flags.some((x) => x.key === f.key)) out.push(`Flag ${f.name} turned off here.`);
  if (before.code.state === "read" && after.code.state === "read" && (before.code.files !== after.code.files || before.code.base !== after.code.base)) out.push(`The diff is now ${plural(after.code.files, "file")} since ${short(after.code.base)}.`);
  if (before.code.state === "read" && after.code.state === "read") {
    for (const [word, was, now] of [["Kubernetes", before.code.kube, after.code.kube], ["dependency", before.code.deps, after.code.deps], ["workflow", before.code.workflows, after.code.workflows], ["Dockerfile", before.code.dockerfiles, after.code.dockerfiles], ["Terraform", before.code.terraform, after.code.terraform], ["Terraform plan", before.code.tfPlan, after.code.tfPlan]] as const) {
      if ((was?.verdict ?? null) !== (now?.verdict ?? null)) out.push(now ? `The ${word} review now says: ${REVIEW_WORD[now.verdict] ?? now.verdict}.` : `The change no longer touches what the ${word} review reads.`);
    }
  }
  const labels = (d: ReachData) => d.customers.map((c) => `${c.key}:${c.value}`).sort().join(",");
  if (labels(before) !== labels(after)) out.push("The environment's customer labels changed.");
  for (const r of after.runners) {
    const was = before.runners.find((x) => x.kind === r.kind && x.name === r.name);
    if (was && was.state !== r.state) out.push(`${r.name} is now ${r.state}.`);
  }
  return out.length ? out.slice(0, max) : ["Some details changed since you looked."];
}

/**
 * One sentence for a decision already made, for the approvals lists: who decided, whether they had opened
 * what it touched, and what it reached at that moment. "Dana approved after looking at what it touched.
 * At the time it reached 2 apps and 3 secrets in Production."
 */
export function reachRecordSentence(record: { decision: string; seen: "same" | "changed" | "not_opened"; by?: string | null; reached?: string | null }): string {
  const verb = record.decision === "reject" ? "rejected" : "approved";
  const how = record.seen === "same" ? "after looking at what it touched" : record.seen === "changed" ? "after looking, though what it touched changed before they decided" : "without opening what it touched";
  const nothing = record.reached?.match(/^Nothing on record in (.+) is tied to this yet$/);
  const at = !record.reached ? "" : nothing ? ` At the time nothing on record in ${nothing[1]} was tied to it.` : ` At the time it ${record.reached.replace(/^Reaches /, "reached ")}.`;
  return `${record.by ?? "An approver"} ${verb} ${how}.${at}`;
}

/** What a governed secret change does, in plain words: "New value (version 4 → 5)", "Back to version 3", "Removed". Never the value. */
export function secretChangeSentence(input: { action: string; rollbackToVersion: number | null; currentVersion: number | null }): string {
  if (input.action === "delete") return input.currentVersion ? `Removed (version ${input.currentVersion} stops being handed out)` : "Removed";
  if (input.action === "rollback") return `Back to version ${input.rollbackToVersion ?? "an earlier one"}${input.currentVersion ? ` from version ${input.currentVersion}` : ""}`;
  return input.currentVersion ? `New value (version ${input.currentVersion} → ${input.currentVersion + 1})` : "First value (version 1)";
}

/** What a governed flag change does: "Off → on for 10%, then 50%, 100%, 15 min apart", "On → off". */
export function flagChangeSentence(input: { enabled: boolean; steps: readonly number[]; stepMinutes: number; currentlyOn: boolean; currentPercent: number }): string {
  const from = input.currentlyOn ? `On${input.currentPercent < 100 ? ` for ${input.currentPercent}%` : ""}` : "Off";
  if (!input.enabled) return `${from} → off`;
  const steps = input.steps.filter((n) => n > 0);
  if (steps.length <= 1) return `${from} → on for ${steps[0] ?? 100}%`;
  return `${from} → on for ${steps[0]}%, then ${steps.slice(1).map((n) => `${n}%`).join(", ")}, ${input.stepMinutes} min apart`;
}
