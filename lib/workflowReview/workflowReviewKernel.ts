/**
 * Workflow change review: before anyone approves a release, read the GitHub Actions workflow files it changes
 * and say what the change gives those workflows that they did not have: more power for the GitHub token, a
 * way to ask for cloud credentials, pull request code running with the repository's secrets, untrusted text
 * pasted into a shell script, actions that can change under the same tag, new secrets read. A change to the
 * pipeline is a change to what can reach production, so it belongs in the blast radius.
 *
 * It compares each workflow file at the live commit with the same file at the commit under review and reports
 * only what the change introduces: a workflow that already had write access is not news, one that gains it is.
 *
 * Read: .github/workflows/*.yml and *.yaml. The rule pack (WF_RULES) can be tuned per environment with tags:
 *   wf-block:<rule>  wf-warn:<rule>  wf-off:<rule>
 *
 * Honesty rules: it reads the files, never runs them, and never says a workflow is safe ("nothing unusual
 * found" is the most it says). It cannot see the repository's default token setting, the actions' own code or
 * who a cloud role trusts, and says so. A file it could not fetch or parse is "not checked", never harmless.
 * Pure: no I/O and no clock.
 */
import { parse as parseYaml } from "yaml";
import { WF_RULES, WF_RULE_IDS, WF_VERDICT_LABEL, type WfAction, type WfFile, type WfFinding, type WfInputFile, type WfReviewReport, type WfRule, type WfSeverity, type WfVerdict } from "./workflowReviewRules";
export { WF_RULES, WF_RULE_IDS, WF_VERDICT_LABEL };
export type { WfAction, WfFile, WfFinding, WfInputFile, WfReviewReport, WfRule, WfSeverity, WfVerdict };

export const WF_MAX_FILES = 8;
export const WF_MAX_BYTES = 512_000;
const SEVERITY_ORDER: WfSeverity[] = ["critical", "high", "medium", "low"];
const WORKFLOW_PATH = /^\.github\/workflows\/[^/]+\.ya?ml$/i;

/** Events other people can cause while the workflow runs with the repository's secrets. */
const RISKY_TRIGGERS = ["pull_request_target", "workflow_run", "issue_comment", "issues", "pull_request_review_comment", "discussion", "discussion_comment", "repository_dispatch"] as const;
const PRIVILEGED_TRIGGERS = ["pull_request_target", "workflow_run"] as const;
const PR_TRIGGERS = ["pull_request", "pull_request_target"] as const;

/**
 * Expressions whose value someone outside the team can choose (GitHub's own hardening guide lists these):
 * titles, bodies, branch names, commit messages and author names of pull requests, issues, comments and pushes.
 */
const UNTRUSTED_EXPR = /\$\{\{[^}]*?\b(github\.head_ref|github\.event\.(?:issue|pull_request|comment|review|review_comment|discussion|discussion_comment|pages|commits|head_commit|workflow_run)\b[^}]*?\b(?:title|body|message|name|email|label|ref|head_branch|page_name|default_branch|display_title))\b[^}]*\}\}/g;
/** A checkout of the pull request's own code: its head commit, branch or refs/pull ref. */
const PR_HEAD_REF = /(github\.event\.pull_request\.head\.(sha|ref)|github\.head_ref|github\.event\.workflow_run\.head_(sha|branch)|refs\/pull\/|github\.event\.number|github\.event\.pull_request\.number)/;
const PR_HEAD_RUN = /\b(gh pr checkout|git (fetch|checkout|switch)\b[^\n]*(refs\/pull\/|\$\{\{[^}]*(head\.(sha|ref)|head_ref|head_sha|head_branch)))/;
const SECRET_REF = /\bsecrets\s*(?:\.\s*([A-Za-z_][A-Za-z0-9_-]*)|\[\s*['"]([A-Za-z_][A-Za-z0-9_-]*)['"]\s*\])/g;

export function isWorkflowPath(path: string): boolean {
  return WORKFLOW_PATH.test(path);
}

type Perms = { kind: "unset" } | { kind: "all"; level: "read" | "write" } | { kind: "scopes"; scopes: Record<string, "read" | "write" | "none"> };

interface JobFacts {
  id: string;
  /** Permissions written on the job itself. */
  own: Perms;
  selfHosted: boolean;
  inheritsSecrets: boolean;
  uses: string[];
  untrusted: string[];
  checksOutPrCode: boolean;
}

export interface WorkflowFacts {
  name: string | null;
  triggers: string[];
  top: Perms;
  jobs: Map<string, JobFacts>;
  uses: Set<string>;
  secrets: Set<string>;
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

function readPerms(v: unknown): Perms {
  if (v === undefined || v === null) return { kind: "unset" };
  if (typeof v === "string") {
    const s = v.trim().toLowerCase();
    if (s === "write-all") return { kind: "all", level: "write" };
    if (s === "read-all") return { kind: "all", level: "read" };
    return { kind: "unset" };
  }
  const o = obj(v);
  if (!o) return { kind: "unset" };
  const scopes: Record<string, "read" | "write" | "none"> = {};
  for (const [k, val] of Object.entries(o)) {
    const level = typeof val === "string" ? val.trim().toLowerCase() : "";
    if (level === "read" || level === "write" || level === "none") scopes[k.trim().toLowerCase()] = level;
  }
  return { kind: "scopes", scopes };
}

function readTriggers(on: unknown): string[] {
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on.filter((x): x is string => typeof x === "string");
  const o = obj(on);
  return o ? Object.keys(o) : [];
}

function runsOnSelfHosted(v: unknown): boolean {
  if (typeof v === "string") return /self-hosted/i.test(v);
  if (Array.isArray(v)) return v.some((x) => typeof x === "string" && /self-hosted/i.test(x));
  const o = obj(v);
  if (!o) return false;
  return runsOnSelfHosted(o.labels) || typeof o.group === "string";
}

/** Reads the parts of a workflow file the review needs; a note when it isn't a readable workflow. */
export function workflowFacts(text: string): WorkflowFacts | { note: string } {
  let doc: unknown;
  try { doc = parseYaml(text, { maxAliasCount: 100, uniqueKeys: false }); } catch { return { note: "V19 could not parse this file as YAML; check it by hand." }; }
  const root = obj(doc);
  const jobsRoot = obj(root?.jobs);
  if (!root || !jobsRoot) return { note: "This file has no jobs, so V19 did not treat it as a workflow." };
  const triggers = readTriggers(root.on ?? (root as Record<string, unknown>)["true"]);
  const jobs = new Map<string, JobFacts>();
  const allUses = new Set<string>();
  for (const [id, raw] of Object.entries(jobsRoot)) {
    const job = obj(raw);
    if (!job) continue;
    const uses: string[] = [];
    const untrusted: string[] = [];
    let checksOutPrCode = false;
    const jobUses = str(job.uses);
    if (jobUses) uses.push(jobUses.trim());
    const steps = Array.isArray(job.steps) ? job.steps : [];
    for (const rawStep of steps) {
      const step = obj(rawStep);
      if (!step) continue;
      const u = str(step.uses)?.trim();
      const w = obj(step.with);
      if (u) {
        uses.push(u);
        if (/^actions\/checkout@/i.test(u) && w) {
          const ref = `${str(w.ref) ?? ""} ${str(w.repository) ?? ""}`;
          if (PR_HEAD_REF.test(ref)) checksOutPrCode = true;
        }
      }
      const run = str(step.run) ?? "";
      const script = /^actions\/github-script@/i.test(u ?? "") && w ? str(w.script) ?? "" : "";
      for (const body of [run, script]) {
        if (!body) continue;
        for (const m of body.matchAll(UNTRUSTED_EXPR)) untrusted.push(m[1]);
        if (PR_HEAD_RUN.test(body)) checksOutPrCode = true;
      }
    }
    for (const u of uses) allUses.add(u);
    jobs.set(id, {
      id, own: readPerms(job.permissions), selfHosted: runsOnSelfHosted(job["runs-on"]),
      inheritsSecrets: typeof job.secrets === "string" && job.secrets.trim().toLowerCase() === "inherit",
      uses, untrusted: [...new Set(untrusted)], checksOutPrCode,
    });
  }
  const secrets = new Set<string>();
  for (const m of text.matchAll(SECRET_REF)) {
    const name = (m[1] ?? m[2]).toUpperCase();
    if (name !== "GITHUB_TOKEN") secrets.add(name);
  }
  return { name: str(root.name)?.trim() || null, triggers, top: readPerms(root.permissions), jobs, uses: allUses, secrets };
}

/** What a job's token can do: its own block, else the workflow's, else unknown (the repository default). */
function effective(job: JobFacts | undefined, top: Perms): Perms {
  return job && job.own.kind !== "unset" ? job.own : top;
}
const writes = (p: Perms): Set<string> => p.kind === "all" ? new Set(p.level === "write" ? ["*"] : []) : p.kind === "scopes" ? new Set(Object.entries(p.scopes).filter(([, l]) => l === "write").map(([s]) => s)) : new Set();

export function wfPolicyFromTags(tags: readonly string[]): { actions: Record<WfRule, WfAction>; changed: Array<{ rule: WfRule; action: Exclude<WfAction, "off"> }>; off: WfRule[] } {
  const actions = Object.fromEntries(WF_RULE_IDS.map((r) => [r, WF_RULES[r].action])) as Record<WfRule, WfAction>;
  for (const raw of tags) {
    const m = raw.trim().toLowerCase().match(/^wf-(block|warn|off):([a-z-]+)$/);
    if (m && (WF_RULE_IDS as string[]).includes(m[2])) actions[m[2] as WfRule] = m[1] as WfAction;
  }
  const changed = WF_RULE_IDS.filter((r) => actions[r] !== "off" && actions[r] !== WF_RULES[r].action).map((r) => ({ rule: r, action: actions[r] as Exclude<WfAction, "off"> }));
  return { actions, changed, off: WF_RULE_IDS.filter((r) => actions[r] === "off") };
}

const pinned = (uses: string): boolean => {
  if (uses.startsWith("./")) return true;
  if (/^docker:\/\//i.test(uses)) return /@sha256:[0-9a-f]{64}$/i.test(uses);
  const at = uses.lastIndexOf("@");
  return at > 0 && /^[0-9a-f]{40}$/i.test(uses.slice(at + 1));
};

/** Null when the change touches no workflow file. */
export function reviewWorkflows(input: { files: readonly WfInputFile[]; tags?: readonly string[] }): WfReviewReport | null {
  if (!input.files.length) return null;
  const policy = wfPolicyFromTags(input.tags ?? []);
  const files: WfFile[] = [];
  const findings: WfFinding[] = [];
  const gained: string[] = [];
  const newSecrets = new Set<string>();
  const seen = new Set<string>();
  const add = (rule: WfRule, file: string, job: string | null, why: string) => {
    const action = policy.actions[rule];
    if (action === "off") return;
    const key = `${rule}|${file}|${job ?? ""}|${why}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ rule, severity: WF_RULES[rule].severity, action, file, job, why, fix: WF_RULES[rule].fix });
  };
  const base = (p: string) => p.split("/").pop() ?? p;

  for (const f of input.files) {
    const change: WfFile["change"] = f.before === null && f.after !== null ? "added" : f.after === null && f.before !== null ? "removed" : "changed";
    const blank = { path: f.path, change, name: base(f.path), jobs: 0, triggers: [] as string[] };
    if (f.unreadable) { files.push({ ...blank, state: "not_checked", note: f.unreadable }); continue; }
    if (f.before === null && f.after === null) { files.push({ ...blank, state: "not_checked", note: "V19 did not fetch this file (too many workflow files in one change)." }); continue; }
    const before = f.before === null ? null : workflowFacts(f.before);
    const after = f.after === null ? null : workflowFacts(f.after);
    if (after && "note" in after) { files.push({ ...blank, state: "not_checked", note: after.note }); continue; }
    if (!after) { files.push({ ...blank, name: before && !("note" in before) ? before.name ?? blank.name : blank.name, state: "read", note: "The change removes this workflow." }); continue; }
    const was = before && !("note" in before) ? before : null;
    files.push({ path: f.path, change, state: "read", note: before && "note" in before ? "The version at the live commit could not be read, so everything here counts as new." : null, name: after.name ?? blank.name, jobs: after.jobs.size, triggers: after.triggers });

    const name = after.name ?? base(f.path);
    const wasTriggers = new Set(was?.triggers ?? []);
    for (const t of RISKY_TRIGGERS) if (after.triggers.includes(t) && !wasTriggers.has(t)) add("risky-trigger", f.path, null, `${name} now starts on ${t}.`);
    const privileged = PRIVILEGED_TRIGGERS.filter((t) => after.triggers.includes(t));
    const prTriggered = PR_TRIGGERS.some((t) => after.triggers.includes(t));
    const wasPrTriggered = PR_TRIGGERS.some((t) => wasTriggers.has(t));
    const wasPrivileged = PRIVILEGED_TRIGGERS.some((t) => wasTriggers.has(t));

    // The whole workflow's own block (jobs without their own inherit it).
    if (was && was.top.kind !== "unset" && after.top.kind === "unset") add("permissions-dropped", f.path, null, `${name} no longer limits its token; jobs without their own block get the repository default.`);

    for (const [id, job] of after.jobs) {
      const old = was?.jobs.get(id);
      const now = effective(job, after.top);
      const then = was ? effective(old, was.top) : ({ kind: "scopes", scopes: {} } as Perms);
      const where = `${name} → ${id}`;
      const nowW = writes(now); const thenW = writes(then);
      if (nowW.has("*") && !thenW.has("*")) { add("write-all", f.path, id, `${where} gets permissions: write-all.`); gained.push(`${id}: everything`); }
      else if (!thenW.has("*")) {
        if (nowW.has("id-token") && !thenW.has("id-token")) { add("id-token", f.path, id, `${where} can now ask for cloud credentials (id-token: write).`); gained.push(`${id}: id-token`); }
        const extra = [...nowW].filter((s) => s !== "id-token" && !thenW.has(s)).sort();
        if (extra.length) { add("write-scope", f.path, id, `${where} gains write access to ${extra.join(", ")}.`); gained.push(...extra.map((s) => `${id}: ${s}`)); }
      }
      // Only when the job's own block went away; losing the workflow's block is reported once above.
      if (old && old.own.kind !== "unset" && now.kind === "unset") add("permissions-dropped", f.path, id, `${where} no longer limits its token.`);

      if (privileged.length && job.checksOutPrCode && !(wasPrivileged && old?.checksOutPrCode)) {
        add("untrusted-checkout", f.path, id, `${where} checks out the pull request's code in a workflow started by ${privileged.join(" or ")}.`);
      }
      const oldExpr = new Set(old?.untrusted ?? []);
      for (const e of job.untrusted) if (!oldExpr.has(e)) add("script-injection", f.path, id, `${where} puts \${{ ${e} }} straight into a script.`);
      if (prTriggered && job.selfHosted && !(wasPrTriggered && old?.selfHosted)) add("self-hosted-pr", f.path, id, `${where} runs pull request code on a self-hosted runner.`);
      if (job.inheritsSecrets && !old?.inheritsSecrets) add("secrets-inherit", f.path, id, `${where} passes every secret to ${job.uses[0] ?? "the called workflow"}.`);
    }

    for (const u of after.uses) if (!pinned(u) && !was?.uses.has(u)) add("unpinned-action", f.path, null, `${name} uses ${u}.`);
    for (const s of after.secrets) if (!was?.secrets.has(s)) { newSecrets.add(s); add("new-secret", f.path, null, `${name} now reads the secret ${s}.`); }
  }

  findings.sort((x, y) => Number(y.action === "block") - Number(x.action === "block") || SEVERITY_ORDER.indexOf(x.severity) - SEVERITY_ORDER.indexOf(y.severity) || x.file.localeCompare(y.file) || (x.job ?? "").localeCompare(y.job ?? ""));
  const counts = { block: findings.filter((f) => f.action === "block").length, warn: findings.filter((f) => f.action === "warn").length };

  const read = files.filter((f) => f.state === "read");
  const unread = files.length - read.length;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const byChange = (c: WfFile["change"]) => read.filter((f) => f.change === c).length;
  const what = [
    byChange("added") ? `${byChange("added")} added` : null,
    byChange("changed") ? `${byChange("changed")} changed` : null,
    byChange("removed") ? `${byChange("removed")} removed` : null,
  ].filter(Boolean).join(", ");
  const top = (list: WfFinding[]) => {
    const labels: string[] = [];
    for (const f of list) {
      const l = `${lower(WF_RULES[f.rule].label)}${f.job ? ` (${f.job})` : ""}`;
      if (!labels.includes(l)) labels.push(l);
      if (labels.length === 2) break;
    }
    return labels.join("; ");
  };

  let verdict: WfVerdict; let sentence: string;
  const head = `Workflows: ${what || "no readable workflow"}.`;
  if (!read.length) { verdict = "not_checked"; sentence = `V19 could not read the workflow file${unread === 1 ? "" : "s"} in this change; check ${unread === 1 ? "it" : "them"} by hand.`; }
  else if (counts.block) { verdict = "stop"; sentence = `${head} The policy says stop: ${top(findings.filter((f) => f.action === "block"))}${counts.block > 2 ? `, and ${counts.block - 2} more` : ""}.`; }
  else if (counts.warn) { verdict = "look"; sentence = `${head} Worth a look: ${top(findings)}${counts.warn > 2 ? `, and ${counts.warn - 2} more` : ""}.`; }
  else { verdict = "routine"; sentence = `${head} Nothing unusual found in what the change adds; V19 did not read the actions' own code.`; }
  if (unread && read.length) sentence += ` ${plural(unread, "workflow file")} could not be read; check by hand.`;

  return { verdict, files, findings, gained, newSecrets: [...newSecrets].sort(), counts, policy: { off: policy.off, changed: policy.changed }, sentence };
}

const lower = (label: string) => label.charAt(0).toLowerCase() + label.slice(1);
