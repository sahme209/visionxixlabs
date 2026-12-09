/**
 * Dependency review before merging, for V19 Code pull requests (pure, no I/O).
 *
 * GitHub's dependency review shows what a pull request changes in its lockfiles and can fail a workflow.
 * V19 does it without a workflow: owners and admins switch it on per environment (tag
 * `merge:deps-review`) and V19 reads every lockfile the pull request changes, at the merge base and at
 * the head commit, with the same review deploy approvals use (lib/depReview). A finding whose rule is set
 * to block for that environment (`dep-block:<rule>`, by default only "same version, different bytes")
 * fails the merge check; the rest are listed as worth a look and never block. The same `dep-*` tags set
 * the dependency review on the environment's deploy approvals, so one policy covers both.
 *
 * Honesty rules: a lockfile V19 could not fetch or parse, a lockfile kind it doesn't read (yarn.lock,
 * pnpm-lock.yaml …), more lockfiles than it reads or any failed read is "couldn't check", which never
 * passes. It never says a change's dependencies are safe and it does not know about vulnerabilities.
 */
import { DEP_RULE_IDS, DEP_RULES, type DepAction, type DepFinding, type DepReviewReport, type DepRule } from "@/lib/depReview/depReviewRules";

export const DEPENDENCY_RULE_TAG = "merge:deps-review";

export function dependencyRuleFromTags(tags: readonly string[] | null | undefined): boolean {
  return Array.isArray(tags) && tags.includes(DEPENDENCY_RULE_TAG);
}

export function withDependencyRuleTag(tags: readonly string[], on: boolean): string[] {
  const rest = tags.filter((tag) => tag !== DEPENDENCY_RULE_TAG);
  return on ? [...rest, DEPENDENCY_RULE_TAG] : rest;
}

const POLICY_TAG = /^dep-(block|warn|off):([a-z-]+)$/;
const REGISTRY_TAG = /^dep-registry:([a-z0-9.-]+(?::\d+)?)$/;

/** The `dep-*` policy tags on an environment (actions and registries), lower case, in order. */
export function dependencyPolicyTags(tags: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(tags)) return [];
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim().toLowerCase();
    const policy = tag.match(POLICY_TAG);
    if (policy && (DEP_RULE_IDS as string[]).includes(policy[2]!) && !out.includes(tag)) out.push(tag);
    else if (REGISTRY_TAG.test(tag) && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** What each rule does on an environment: its own tag, else the rule's default. The last tag for a rule wins, as in the review. */
export function dependencyActions(tags: readonly string[] | null | undefined): Record<DepRule, DepAction> {
  const actions = Object.fromEntries(DEP_RULE_IDS.map((rule) => [rule, DEP_RULES[rule].action])) as Record<DepRule, DepAction>;
  for (const tag of dependencyPolicyTags(tags)) {
    const m = tag.match(POLICY_TAG);
    if (m) actions[m[2] as DepRule] = m[1] as DepAction;
  }
  return actions;
}

/**
 * Replaces an environment's `dep-block|warn|off:` tags with the given actions, writing a tag only where the
 * action differs from the rule's default. Registries and every other tag stay as they were.
 */
export function withDependencyActions(tags: readonly string[], actions: Partial<Record<DepRule, DepAction>>): string[] {
  const rest = tags.filter((tag) => !POLICY_TAG.test(tag.trim().toLowerCase()));
  const current = dependencyActions(tags);
  const next: string[] = [];
  for (const rule of DEP_RULE_IDS) {
    const action = actions[rule] ?? current[rule];
    if (action !== DEP_RULES[rule].action) next.push(`dep-${action}:${rule}`);
  }
  return [...rest, ...next];
}

const STRENGTH: Record<DepAction, number> = { off: 0, warn: 1, block: 2 };

/**
 * One policy for several environments a pull request deploys to: each rule takes its strictest action
 * (block over warn over off), and a registry counts as the company's own only when every environment lists it.
 */
export function combineDependencyPolicies(tagLists: ReadonlyArray<readonly string[]>): string[] {
  if (tagLists.length === 0) return [];
  if (tagLists.length === 1) return dependencyPolicyTags(tagLists[0]);
  const actions = tagLists.map((tags) => dependencyActions(tags));
  const out: string[] = [];
  for (const rule of DEP_RULE_IDS) {
    const strictest = actions.map((a) => a[rule]).reduce((x, y) => (STRENGTH[y] > STRENGTH[x] ? y : x));
    if (strictest !== DEP_RULES[rule].action) out.push(`dep-${strictest}:${rule}`);
  }
  const registries = tagLists.map((tags) => dependencyPolicyTags(tags).filter((tag) => REGISTRY_TAG.test(tag)));
  for (const tag of registries[0] ?? []) if (registries.every((list) => list.includes(tag))) out.push(tag);
  return out;
}

export interface DependencyEvidence {
  /** False when V19 could not read what it needed; then the rule never passes. */
  complete: boolean;
  /** Null when the pull request changes no lockfile. */
  report: DepReviewReport | null;
}

export const UNREADABLE_DEPENDENCIES: DependencyEvidence = { complete: false, report: null };

export function findingPlace(finding: DepFinding): string {
  const version = finding.to ?? finding.from;
  return `${DEP_RULES[finding.rule].label}: ${finding.name}${version ? ` ${version}` : ""} (${finding.file})`;
}

export interface DependencyDecision {
  /** Couldn't read a lockfile, or a lockfile kind V19 doesn't read. */
  unverifiable: boolean;
  /** Lockfiles V19 couldn't check, with why (at most 10). */
  notChecked: string[];
  /** Findings the policy blocks (at most 20). */
  blocked: string[];
  /** Findings worth a look that never block (at most 20). */
  worthALook: string[];
}

export function decideDependencies(evidence: DependencyEvidence | null | undefined): DependencyDecision {
  if (!evidence || !evidence.complete) return { unverifiable: true, notChecked: [], blocked: [], worthALook: [] };
  const report = evidence.report;
  if (!report) return { unverifiable: false, notChecked: [], blocked: [], worthALook: [] };
  const notChecked = report.files.filter((file) => file.state === "not_checked").map((file) => `${file.path}${file.note ? ` (${file.note.replace(/[.]$/, "")})` : ""}`);
  return {
    unverifiable: notChecked.length > 0,
    notChecked: notChecked.slice(0, 10),
    blocked: report.findings.filter((f) => f.action === "block").slice(0, 20).map(findingPlace),
    worthALook: report.findings.filter((f) => f.action === "warn").slice(0, 20).map(findingPlace),
  };
}

/** One line for the pull request page and the compare plan. */
export function dependencySummary(evidence: DependencyEvidence | null | undefined): string {
  const decision = decideDependencies(evidence);
  if (!evidence || !evidence.complete) return "V19 couldn't read the lockfiles this pull request changes.";
  if (!evidence.report) return "This pull request changes no lockfile V19 knows of.";
  if (decision.notChecked.length) return `V19 couldn't check ${decision.notChecked.join("; ")}.`;
  return evidence.report.sentence;
}
